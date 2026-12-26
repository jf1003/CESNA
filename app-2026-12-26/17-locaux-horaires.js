    // -------------------------------------------------------------
    // GESTION DES LOCAUX (administrateurs) : locaux par implantation, attribution aux UE, agenda d'occupation
    //  - collection Firestore « locaux » (réservée aux admins) : { implantation, etage, numero, capacite, tbi }
    //  - le local d'une UE est recopié dans la fiche du cours (localId, localLabel, localSessions) : les profs
    //    le lisent donc sans accéder à la liste des locaux. Exceptions par séance : localSessions[idSéance].
    // -------------------------------------------------------------
    const LOCAUX_LS_KEY = "CESNA_LOCAUX_V1" + YEAR_SUFFIX;
    const LOCAUX_COLLECTION = "locaux";
    const IMPLANTATIONS = ["Jambes", "Masson", "Hôpital"];
    let locaux = [];
    let locauxSyncStarted = false;
    let locPayloads = {};
    let locAssignCourseId = '';

    function loadLocauxLocal() {
      try {
        const a = JSON.parse(localStorage.getItem(LOCAUX_LS_KEY) || '[]');
        return Array.isArray(a) ? a.filter(r => r && r.id && r.numero) : [];
      } catch (e) { return []; }
    }
    function saveLocauxLocal() {
      try { localStorage.setItem(LOCAUX_LS_KEY, JSON.stringify(locaux)); } catch (e) { /* ignoré */ }
    }
    function setLocMsg(text) {
      const el = document.getElementById('locMsg');
      if (!el) return;
      el.textContent = text || '';
      el.classList.toggle('hidden', !text);
    }
    function ensureLocauxSync() {
      if (locauxSyncStarted) return;
      locauxSyncStarted = true;
      locaux = loadLocauxLocal();
      if (!db || !isLoggedAdmin()) return;
      yc(LOCAUX_COLLECTION).onSnapshot(snap => {
        const list = [];
        snap.forEach(d => {
          const r = Object.assign({}, d.data(), {id: d.id});
          if (r.numero) list.push(r);
        });
        locaux = list;
        saveLocauxLocal();
        setLocMsg('');
        onLocauxChanged();
      }, err => {
        console.warn("Erreur Firestore (locaux) :", err);
        setLocMsg(err && err.code === 'permission-denied'
          ? "Liste des locaux non synchronisée : ajoutez la collection « locaux » dans les règles Firestore."
          : "Liste des locaux non synchronisée (hors ligne ?).");
      });
    }

    function roomShort(r) { return `${r.implantation} · local ${r.numero}`; }
    function roomLong(r) {
      const et = String(r.etage || '').trim();
      return `${r.implantation} · ${et !== '' ? 'étage ' + et + ' · ' : ''}local ${r.numero} · ${r.capacite} places${r.tbi ? ' · TBI' : ''}`;
    }
    function sortedLocaux() {
      return locaux.slice().sort((a, b) =>
        (IMPLANTATIONS.indexOf(a.implantation) - IMPLANTATIONS.indexOf(b.implantation)) ||
        String(a.etage || '').localeCompare(String(b.etage || ''), 'fr', {numeric: true}) ||
        String(a.numero).localeCompare(String(b.numero), 'fr', {numeric: true}));
    }
    function roomUsage(roomId) {
      return courses.filter(c => c.localId === roomId || Object.values(c.localSessions || {}).some(x => x && x.id === roomId)).length;
    }

    // Options de liste déroulante des locaux, regroupées par implantation
    function roomOptionsHtml(selectedId, emptyLabel) {
      let html = `<option value="">${escapeHtml(emptyLabel)}</option>`;
      IMPLANTATIONS.forEach(imp => {
        const rooms = sortedLocaux().filter(r => r.implantation === imp);
        if (!rooms.length) return;
        html += `<optgroup label="${escapeHtml(imp)}">` + rooms.map(r => {
          const et = String(r.etage || '').trim();
          return `<option value="${r.id}"${r.id === selectedId ? ' selected' : ''}>${escapeHtml((et !== '' ? 'Ét. ' + et + ' · ' : '') + 'local ' + r.numero + ' (' + r.capacite + ' pl.' + (r.tbi ? ', TBI' : '') + ')')}</option>`;
        }).join('') + '</optgroup>';
      });
      if (selectedId && !locaux.some(r => r.id === selectedId)) {
        html += `<option value="${escapeHtml(selectedId)}" selected>(local introuvable)</option>`;
      }
      return html;
    }

    // Liste « Local » du formulaire de cours
    function fillLocalSelect() {
      const sel = document.getElementById('cmLocal');
      if (!sel) return;
      ensureLocauxSync();
      sel.innerHTML = roomOptionsHtml('', '— aucun local —');
    }

    // Badge « 📍 local » dans l'en-tête (visible aussi pour les profs : lu dans la fiche du cours)
    function refreshLocalBadge() {
      const b = document.getElementById('courseLocalBadge');
      if (!b) return;
      const c = currentCourseId ? courses.find(x => x.id === currentCourseId) : null;
      const txt = c && c.localLabel ? c.localLabel : '';
      b.textContent = txt ? '📍 ' + txt : '';
      b.classList.toggle('hidden', !txt);
      const r = c && isLoggedAdmin() ? locaux.find(x => x.id === c.localId) : null;
      b.title = r ? roomLong(r) : '';
    }

    // Local d'exception d'une séance (null si la séance suit le local de l'UE)
    function sessionLocalException(sessId) {
      const c = currentCourseId ? courses.find(x => x.id === currentCourseId) : null;
      const x = c && c.localSessions ? c.localSessions[sessId] : null;
      return x && x.id && x.id !== c.localId ? x : null;
    }

    // ----- fenêtre -----
    async function openLocauxModal() {
      if (!isLoggedAdmin()) return;
      lhSelf = false;
      ensureLocauxSync();
      document.getElementById('locauxModal').classList.remove('hidden');
      resetRoomForm();
      renderLocauxList();
      renderLocAssignSelect();
      showLocTab('rooms');
      await refreshLocPayloads(false);
    }
    function closeLocauxModal() {
      document.getElementById('locauxModal').classList.add('hidden');
    }
    function showLocTab(tab) {
      ['rooms', 'assign', 'agenda', 'teacher'].forEach(t => {
        document.getElementById('locPane_' + t).classList.toggle('hidden', t !== tab);
        const b = document.getElementById('locTab_' + t);
        b.classList.toggle('bg-white', t === tab);
        b.classList.toggle('text-[#0a3a60]', t === tab);
        b.classList.toggle('bg-white/10', t !== tab);
        b.classList.toggle('text-white', t !== tab);
      });
      if (tab === 'agenda') renderLocAgenda();
      if (tab === 'assign') loadLocAssign();
      if (tab === 'teacher') openTeacherAgendaTab();
    }
    async function refreshLocPayloads(force) {
      try { locPayloads = await fetchAllPayloads(!!force); } catch (e) { locPayloads = {}; }
      const pane = ['rooms', 'assign', 'agenda', 'teacher'].find(t => !document.getElementById('locPane_' + t).classList.contains('hidden'));
      if (pane === 'agenda') renderLocAgenda();
      if (pane === 'assign') loadLocAssign();
      if (pane === 'teacher') renderTeacherAgenda();
    }
    function onLocauxChanged() {
      renderLocauxList();
      fillLocalSelect();
      refreshLocalBadge();
      const m = document.getElementById('locauxModal');
      if (m && !m.classList.contains('hidden')) {
        renderLocAssignSelect();
        const pane = ['rooms', 'assign', 'agenda', 'teacher'].find(t => !document.getElementById('locPane_' + t).classList.contains('hidden'));
        if (pane === 'agenda') renderLocAgenda();
      }
    }

    // ----- onglet « Locaux » : liste + formulaire -----
    function renderLocauxList() {
      const tbody = document.getElementById('locauxListBody');
      if (!tbody) return;
      const filt = (document.getElementById('locFilterImp') || {}).value || '';
      const rows = sortedLocaux().filter(r => !filt || r.implantation === filt);
      tbody.innerHTML = rows.length ? '' : '<tr><td colspan="7" class="px-2 py-6 text-center text-slate-400">Aucun local. Ajoutez-en avec le formulaire.</td></tr>';
      rows.forEach(r => {
        const used = roomUsage(r.id);
        const tr = document.createElement('tr');
        tr.className = 'hover:bg-yellow-50';
        tr.innerHTML = `
          <td class="px-2 py-1 font-semibold">${escapeHtml(r.implantation)}</td>
          <td class="px-2 py-1">${escapeHtml(String(r.etage || '–'))}</td>
          <td class="px-2 py-1 font-bold">${escapeHtml(String(r.numero))}</td>
          <td class="px-2 py-1 text-right">${r.capacite}</td>
          <td class="px-2 py-1 text-center">${r.tbi ? '<span class="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 font-bold">TBI</span>' : '<span class="text-slate-300">–</span>'}</td>
          <td class="px-2 py-1 text-center">${used || '<span class="text-slate-300">0</span>'}</td>
          <td class="px-2 py-1 text-right whitespace-nowrap">
            <button class="px-1.5 py-0.5 text-blue-700 hover:bg-blue-100 rounded font-semibold" onclick="editRoom('${r.id}')">Modifier</button>
            <button class="px-1.5 py-0.5 text-rose-700 hover:bg-rose-100 rounded font-semibold" onclick="deleteRoom('${r.id}')" title="Supprimer">🗑</button>
          </td>`;
        tbody.appendChild(tr);
      });
    }
    function resetRoomForm() {
      ['lrEditId', 'lrEtage', 'lrNumero', 'lrCapacite'].forEach(id => { document.getElementById(id).value = ''; });
      document.getElementById('lrImplantation').value = IMPLANTATIONS[0];
      document.getElementById('lrTbi').checked = false;
      document.getElementById('roomFormTitle').textContent = 'Nouveau local';
    }
    function editRoom(id) {
      const r = locaux.find(x => x.id === id);
      if (!r) return;
      document.getElementById('lrEditId').value = r.id;
      document.getElementById('lrImplantation').value = r.implantation;
      document.getElementById('lrEtage').value = r.etage || '';
      document.getElementById('lrNumero').value = r.numero;
      document.getElementById('lrCapacite').value = r.capacite;
      document.getElementById('lrTbi').checked = !!r.tbi;
      document.getElementById('roomFormTitle').textContent = `Modifier : ${roomShort(r)}`;
    }
    function saveRoomForm() {
      const v = id => document.getElementById(id).value.trim();
      const implantation = v('lrImplantation'), etage = v('lrEtage'), numero = v('lrNumero');
      const capacite = parseInt(v('lrCapacite'), 10);
      const editId = v('lrEditId');
      if (!IMPLANTATIONS.includes(implantation) || !numero) { alert("L'implantation et le numéro du local sont obligatoires."); return; }
      if (!(capacite >= 1 && capacite <= 999)) { alert("Indiquez la capacité maximale en nombre d'étudiants (1 à 999)."); return; }
      if (locaux.some(r => r.id !== editId && r.implantation === implantation && String(r.numero).toLowerCase() === numero.toLowerCase())) {
        alert(`Le local ${numero} existe déjà à ${implantation}.`); return;
      }
      const room = {id: editId || ('l_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5)),
        implantation, etage, numero, capacite, tbi: document.getElementById('lrTbi').checked};
      const i = locaux.findIndex(r => r.id === room.id);
      if (i >= 0) locaux[i] = room; else locaux.push(room);
      saveLocauxLocal();
      if (db) {
        const {id, ...data} = room;
        yc(LOCAUX_COLLECTION).doc(id).set(data).catch(err => {
          console.warn("Échec d'écriture du local :", err);
          setLocMsg(err && err.code === 'permission-denied'
            ? "Local non synchronisé : ajoutez la collection « locaux » dans les règles Firestore."
            : "Local non synchronisé (hors ligne ?).");
        });
      }
      propagateRoomChange(room);
      resetRoomForm();
      onLocauxChanged();
    }
    // le nom du local est recopié dans les cours : on le met à jour si le local change
    function propagateRoomChange(room) {
      courses.slice().forEach(c => {
        let changed = false;
        const upd = Object.assign({}, c);
        if (c.localId === room.id && c.localLabel !== roomShort(room)) { upd.localLabel = roomShort(room); changed = true; }
        if (c.localSessions) {
          const ls = Object.assign({}, c.localSessions);
          Object.keys(ls).forEach(k => {
            if (ls[k] && ls[k].id === room.id && (ls[k].label !== roomShort(room) || ls[k].num !== room.numero)) {
              ls[k] = {id: room.id, label: roomShort(room), num: room.numero}; changed = true;
            }
          });
          upd.localSessions = ls;
        }
        if (changed) upsertCourse(upd);
      });
    }
    function deleteRoom(id) {
      const r = locaux.find(x => x.id === id);
      if (!r) return;
      const used = roomUsage(id);
      if (!confirm(`Supprimer le local « ${roomShort(r)} » ?` + (used ? `\n\nIl est attribué à ${used} cours : leur local sera retiré.` : ''))) return;
      courses.slice().forEach(c => {
        const hasSess = Object.values(c.localSessions || {}).some(x => x && x.id === id);
        if (c.localId !== id && !hasSess) return;
        const upd = Object.assign({}, c);
        if (c.localId === id) { upd.localId = ''; upd.localLabel = ''; }
        const ls = {};
        Object.keys(c.localSessions || {}).forEach(k => { if (c.localSessions[k].id !== id) ls[k] = c.localSessions[k]; });
        upd.localSessions = ls;
        upsertCourse(upd);
      });
      locaux = locaux.filter(x => x.id !== id);
      saveLocauxLocal();
      if (db) yc(LOCAUX_COLLECTION).doc(id).delete().catch(err => console.warn("Suppression du local impossible :", err));
      resetRoomForm();
      onLocauxChanged();
    }

    // ----- calcul de l'occupation (toutes les séances de tous les cours) -----
    function toMin(str, dflt) {
      const m = String(str || '').match(/(\d{1,2})\s*[:hH]\s*(\d{2})?/);
      return m ? parseInt(m[1], 10) * 60 + parseInt(m[2] || '0', 10) : dflt;
    }
    function parseDateInPayload(p, str) {
      const bak = adminMetadata;
      try { adminMetadata = p.adminMetadata || {}; return parseSessionDate(str); } finally { adminMetadata = bak; }
    }
    function dateKey(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
    function fmtDM(d) { return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`; }
    function mondayOf(d) {
      const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
      x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
      return x;
    }
    function academicYearOf(d) { return d.getMonth() >= 8 ? d.getFullYear() : d.getFullYear() - 1; }

    // override : {id, patch} pour simuler l'attribution en cours d'édition d'un cours
    function computeOccupancy(payloads, override) {
      const entries = [];
      let noRoom = 0;
      courses.forEach(c0 => {
        const p = payloads[c0.id];
        if (!p || !Array.isArray(p.sessions)) return;
        const c = (override && override.id === c0.id) ? Object.assign({}, c0, override.patch) : c0;
        const pSess = (override && override.id === c0.id && override.sess)
          ? p.sessions.map(x => x.id === override.sess.id ? Object.assign({}, x, override.sess) : x) : p.sessions;
        pSess.forEach(sess => {
          const dd = parseDateInPayload(p, sess.date);
          if (!dd) return;
          const exc = c.localSessions && c.localSessions[sess.id];
          const roomId = (exc && exc.id) || c.localId;
          if (!roomId) { noRoom++; return; }
          entries.push({
            roomId, courseId: c.id, code: c.codeUE, title: c.titre || c.intituleUE, teacher: c.enseignant,
            sessId: sess.id, date: new Date(dd.year, dd.month - 1, dd.day),
            start: toMin(sess.start, 0), end: toMin(sess.end, 1440), startTxt: sess.start || '', endTxt: sess.end || '',
            students: (p.students || []).length, periods: sessionPeriods(sess) || 0, dayparts: dayPartsOf(toMin(sess.start, 0), toMin(sess.end, 1440)), conflict: []
          });
        });
      });
      const byKey = {};
      entries.forEach(e => { const k = e.roomId + '|' + dateKey(e.date); (byKey[k] = byKey[k] || []).push(e); });
      Object.values(byKey).forEach(list => {
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
          const a = list[i], b = list[j];
          if (a.courseId === b.courseId) continue;
          if (a.start < b.end && b.start < a.end) { a.conflict.push(b); b.conflict.push(a); }
        }
      });
      entries.forEach(e => {
        const r = locaux.find(x => x.id === e.roomId);
        e.over = !!(r && e.students > r.capacite);
      });
      return {entries, noRoom};
    }

    // Moment de la journée : matin (avant 12h30), après-midi (12h30-17h), soir (dès 17h)
    const DAYPART_LABEL = {M: 'matin', A: 'après-midi', S: 'soir'};
    function dayPartsOf(a, b) {
      const out = [];
      if (a < 750 && b > 0) out.push('M');
      if (a < 1020 && b > 750) out.push('A');
      if (b > 1020) out.push('S');
      return out.length ? out : ['M'];
    }
    function dayPartsText(entries, long) {
      const set = new Set();
      entries.forEach(e => e.dayparts.forEach(x => set.add(x)));
      const arr = ['M', 'A', 'S'].filter(x => set.has(x));
      return long ? arr.map(x => DAYPART_LABEL[x]).join(' + ') : arr.join('+');
    }

    function courseColor(id) {
      let h = 0;
      for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
      return `hsl(${h}, 55%, 42%)`;
    }

    // ----- onglet « Attribution par UE » -----
    function renderLocAssignSelect() {
      const sel = document.getElementById('laCourse');
      if (!sel) return;
      const keep = locAssignCourseId || sel.value;
      const q = locSearchNorm((document.getElementById('laSearch') || {}).value || '');
      const list = sortedCourses().filter(c => !q || c.id === keep ||
        locSearchNorm([c.codeUE, c.titre, c.intituleUE, c.localLabel, c.section, c.bloc].join(' ')).includes(q));
      sel.innerHTML = `<option value="">${q ? `— ${list.filter(c => c.id !== keep).length} UE trouvée(s) —` : '— choisissez une UE —'}</option>` + list.map(c =>
        `<option value="${c.id}">${escapeHtml(c.codeUE + ' - ' + (c.titre || c.intituleUE))}${c.localLabel ? escapeHtml('  →  ' + c.localLabel) : ''}</option>`).join('');
      sel.value = keep || '';
    }
    function locSearchNorm(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(); }
    // Recherche d'UE : filtre la liste ; Entrée (ou une seule UE trouvée) sélectionne directement
    function onLocAssignSearch(enter) {
      const sel = document.getElementById('laCourse'), inp = document.getElementById('laSearch');
      if (!sel || !inp) return;
      renderLocAssignSelect();
      const opts = Array.from(sel.options).filter(o => o.value);
      const hit = opts.filter(o => o.value !== locAssignCourseId);
      const pick = opts.length === 1 ? opts[0] : (enter && hit.length ? hit[0] : null);
      if (pick && pick.value !== locAssignCourseId) { sel.value = pick.value; loadLocAssign(); }
    }
    function sessionsOfPayload(p) {
      return (p && Array.isArray(p.sessions) ? p.sessions : []).map(s => ({s, d: parseDateInPayload(p, s.date)}))
        .sort((a, b) => {
          const ka = a.d ? new Date(a.d.year, a.d.month - 1, a.d.day).getTime() : 0, kb = b.d ? new Date(b.d.year, b.d.month - 1, b.d.day).getTime() : 0;
          return ka - kb || String(a.s.start || '').localeCompare(String(b.s.start || ''));
        }).map(x => x.s);
    }
    function loadLocAssign() {
      locAssignCourseId = document.getElementById('laCourse').value;
      const box = document.getElementById('laBody');
      const c = courses.find(x => x.id === locAssignCourseId);
      if (!c) { box.innerHTML = '<p class="text-xs text-slate-500 py-6 text-center">Choisissez une UE pour définir son local.</p>'; return; }
      const p = locPayloads[c.id];
      const sess = sessionsOfPayload(p);
      const exc = c.localSessions || {};
      let html = `<div class="grid md:grid-cols-3 gap-3 items-end mb-3">
        <div class="md:col-span-2">
          <label class="block text-slate-600 font-semibold mb-0.5 text-[11px]">Local de l'UE (par défaut pour toutes les séances)</label>
          <select id="laDefault" onchange="checkLocAssign()" class="w-full bg-white border border-slate-300 rounded px-2 py-1.5 text-xs">${roomOptionsHtml(c.localId || '', '— aucun local —')}</select>
        </div>
        <div class="text-xs text-slate-600">${p ? `<strong>${(p.students || []).length}</strong> étudiant(s) · <strong>${sess.length}</strong> séance(s) · <strong>${sess.reduce((a, x) => a + (sessionPeriods(x) || 0), 0)}</strong> périodes encodées${c.periodes ? ' sur ' + escapeHtml(String(c.periodes)) + ' prévues' : ''}` : '<span class="text-slate-400">registre non chargé</span>'}</div>
      </div>
      <div id="laWarn" class="mb-3 space-y-1"></div>`;
      if (!sess.length) {
        html += `<p class="text-xs text-slate-500 border border-dashed border-slate-300 rounded p-3">Aucune séance n'est encore encodée pour cette UE. Le local par défaut s'appliquera automatiquement dès que les séances seront créées.</p>`;
      } else {
        html += `<p class="text-[11px] text-slate-500 mb-1">Exception : choisissez un autre local pour une séance précise (sinon elle suit le local de l'UE).</p>
        <div class="border border-slate-300 rounded overflow-auto max-h-[48vh]"><table class="w-full text-xs">
          <thead class="bg-slate-200 text-slate-700 sticky top-0"><tr><th class="text-left px-2 py-1.5">Date</th><th class="text-left px-2 py-1.5">Horaire</th><th class="text-right px-2 py-1.5">Périodes</th><th class="text-left px-2 py-1.5">Local de la séance</th></tr></thead><tbody class="divide-y divide-slate-200">`;
        sess.forEach((s, i) => {
          const sel = exc[s.id] && exc[s.id].id ? exc[s.id].id : '';
          html += `<tr class="${i % 2 ? 'bg-white' : 'bg-amber-50/40'}"><td class="px-2 py-1 font-semibold">${escapeHtml(s.date)}</td><td class="px-2 py-1">${escapeHtml((s.start || '') + ' - ' + (s.end || ''))}</td><td class="px-2 py-1 text-right">${sessionPeriods(s) === null ? '–' : sessionPeriods(s)}</td>
            <td class="px-2 py-1"><select data-sess="${escapeHtml(s.id)}" onchange="checkLocAssign()" class="la-sess w-full max-w-md bg-white border border-slate-300 rounded px-2 py-1 text-xs">${roomOptionsHtml(sel, '↳ local de l\'UE')}</select></td></tr>`;
        });
        html += '</tbody></table></div>';
      }
      html += `<div class="flex justify-end gap-2 mt-3"><button onclick="saveLocAssign()" class="px-4 py-1.5 text-xs font-bold bg-[#0a3a60] text-white hover:bg-blue-900 rounded shadow">Enregistrer le local</button></div>`;
      box.innerHTML = html;
      checkLocAssign();
    }
    function readLocAssignForm() {
      const localId = document.getElementById('laDefault').value;
      const room = locaux.find(r => r.id === localId);
      const patch = {localId, localLabel: room ? roomShort(room) : (localId ? '' : ''), localSessions: {}};
      document.querySelectorAll('#laBody .la-sess').forEach(sel => {
        const r = locaux.find(x => x.id === sel.value);
        if (r && r.id !== localId) patch.localSessions[sel.dataset.sess] = {id: r.id, label: roomShort(r), num: r.numero};
      });
      return patch;
    }
    // Avertissements (sans blocage) : local occupé au même moment, local trop petit
    function checkLocAssign() {
      const c = courses.find(x => x.id === locAssignCourseId);
      const warn = document.getElementById('laWarn');
      if (!c || !warn) return;
      const patch = readLocAssignForm();
      const occ = computeOccupancy(locPayloads, {id: c.id, patch});
      const mine = occ.entries.filter(e => e.courseId === c.id);
      const msgs = [];
      mine.filter(e => e.conflict.length).forEach(e => {
        const others = [...new Set(e.conflict.map(o => o.code))].join(', ');
        msgs.push(`⚠ ${fmtDM(e.date)} ${e.startTxt}-${e.endTxt} : local déjà occupé par ${others}.`);
      });
      const seenCap = new Set();
      mine.filter(e => e.over).forEach(e => {
        if (seenCap.has(e.roomId)) return; seenCap.add(e.roomId);
        const r = locaux.find(x => x.id === e.roomId);
        msgs.push(`⚠ Capacité dépassée : ${e.students} étudiants pour ${r.capacite} places (${roomShort(r)}).`);
      });
      warn.innerHTML = msgs.length
        ? msgs.slice(0, 12).map(m => `<div class="text-xs font-semibold text-amber-800 bg-amber-100 border border-amber-300 rounded px-2 py-1">${escapeHtml(m)}</div>`).join('') + (msgs.length > 12 ? `<div class="text-[11px] text-slate-500">… et ${msgs.length - 12} autre(s)</div>` : '')
        : (patch.localId ? '<div class="text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2 py-1">✔ Aucun conflit d\'horaire ni de capacité détecté.</div>' : '');
    }
    function saveLocAssign() {
      const c = courses.find(x => x.id === locAssignCourseId);
      if (!c) return;
      upsertCourse(Object.assign({}, c, readLocAssignForm()));
      renderLocAssignSelect();
      loadLocAssign();
    }

    // ----- onglet « Agenda d'occupation » -----
    function renderLocAgenda() {
      const box = document.getElementById('lgBody');
      if (!box) return;
      const occ = computeOccupancy(locPayloads, null);
      const ySel = document.getElementById('lgYear');
      const today = new Date();
      const years = [...new Set(occ.entries.map(e => academicYearOf(e.date)).concat([academicYearOf(today)]))].sort();
      const wantY = parseInt(ySel.value, 10) || academicYearOf(today);
      ySel.innerHTML = years.map(y => `<option value="${y}"${y === wantY ? ' selected' : ''}>${y}-${y + 1}</option>`).join('');
      const Y = years.includes(wantY) ? wantY : years[years.length - 1];
      ySel.value = Y;

      const impF = document.getElementById('lgImp').value;
      const etF = document.getElementById('lgEtage').value;
      const etages = [...new Set(sortedLocaux().filter(r => !impF || r.implantation === impF).map(r => String(r.etage || '')))];
      const etSel = document.getElementById('lgEtage');
      etSel.innerHTML = '<option value="">Tous les étages</option>' + etages.map(e => `<option value="${escapeHtml(e)}"${e === etF ? ' selected' : ''}>${e === '' ? '(sans étage)' : 'Étage ' + escapeHtml(e)}</option>`).join('');
      const etFinal = etages.includes(etF) ? etF : '';

      const rooms = sortedLocaux().filter(r => (!impF || r.implantation === impF) && (!etFinal || String(r.etage || '') === etFinal));
      if (!rooms.length) { box.innerHTML = '<p class="text-xs text-slate-500 py-8 text-center">Aucun local à afficher. Créez d\'abord vos locaux (onglet « Locaux »).</p>'; return; }

      let head = '', body = '';
      const mode = document.getElementById('lgMode').value;
      document.getElementById('lgMonthBox').classList.toggle('hidden', mode !== 'day');
      if (mode === 'week') {
      const start = mondayOf(new Date(Y, 8, 1));
      const end = new Date(Y + 1, 7, 31);
      const nWeeks = Math.round((mondayOf(end) - start) / (7 * 86400000)) + 1;
      const weekIdx = d => Math.round((mondayOf(d) - start) / (7 * 86400000));
      const cells = {};
      occ.entries.forEach(e => {
        const wi = weekIdx(e.date);
        if (wi < 0 || wi >= nWeeks) return;
        const k = e.roomId + '|' + wi;
        (cells[k] = cells[k] || []).push(e);
      });
      window.__locCells = cells;

      const weeks = Array.from({length: nWeeks}, (_, i) => { const d = new Date(start); d.setDate(d.getDate() + i * 7); return d; });
      const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
      let monthRow = '';
      for (let i = 0; i < nWeeks;) {
        const ref = new Date(weeks[i]); ref.setDate(ref.getDate() + 3);
        let j = i;
        while (j < nWeeks) { const r2 = new Date(weeks[j]); r2.setDate(r2.getDate() + 3); if (r2.getMonth() !== ref.getMonth()) break; j++; }
        monthRow += `<th colspan="${j - i}" class="px-1 py-1 text-center font-bold border-r border-slate-500 bg-[#0a3a60] text-white">${MONTHS[ref.getMonth()]}</th>`;
        i = j;
      }
      const curWeek = weekIdx(today);
      head = `<thead class="sticky top-0 z-20"><tr><th rowspan="2" class="sticky left-0 z-30 bg-[#0a3a60] text-white text-left px-2 py-1 min-w-[170px] border-r border-slate-500">Local</th>${monthRow}</tr><tr>` +
        weeks.map((d, i) => `<th class="px-0 py-0.5 text-[9px] font-normal text-center ${i === curWeek ? 'bg-amber-400 text-slate-900 font-bold' : 'bg-[#082d4a] text-white'} border-r border-slate-600 min-w-[38px]">${fmtDM(d)}</th>`).join('') + '</tr></thead>';

      body = '<tbody>';
      let lastImp = '';
      rooms.forEach(r => {
        if (r.implantation !== lastImp) {
          lastImp = r.implantation;
          body += `<tr><td class="bg-slate-300 py-1 z-10" colspan="${nWeeks + 1}"><span class="sticky left-0 inline-block px-2 font-bold text-slate-800">📍 ${escapeHtml(lastImp)}</span></td></tr>`;
        }
        body += `<tr data-room="${r.id}" class="hover:bg-yellow-50"><td class="sticky left-0 z-10 bg-white px-2 py-1 border-b border-r border-slate-300 whitespace-nowrap"><span class="font-bold">${escapeHtml(String(r.numero))}</span> <span class="text-slate-500">· ét. ${escapeHtml(String(r.etage || '–'))} · ${r.capacite} pl. · ${occ.entries.filter(e => e.roomId === r.id && academicYearOf(e.date) === Y).reduce((a, e) => a + e.periods, 0)} p</span>${r.tbi ? ' <span class="px-1 rounded bg-sky-100 text-sky-800 font-bold text-[9px]">TBI</span>' : ''}</td>`;
        for (let i = 0; i < nWeeks; i++) {
          const list = cells[r.id + '|' + i] || [];
          if (!list.length) { body += `<td class="border-b border-r border-slate-200 ${i === curWeek ? 'bg-amber-50' : ''}"></td>`; continue; }
          const byCourse = {};
          list.forEach(e => { (byCourse[e.courseId] = byCourse[e.courseId] || []).push(e); });
          const ids = Object.keys(byCourse);
          const bad = list.some(e => e.conflict.length);
          const over = list.some(e => e.over);
          const tip = list.sort((a, b) => a.date - b.date || a.start - b.start).map(e => `${fmtDM(e.date)} ${e.startTxt}-${e.endTxt} (${dayPartsText([e], true)}, ${e.periods} p) · ${e.code} ${e.title}${e.conflict.length ? ' ⚠ CONFLIT' : ''}${e.over ? ' ⚠ capacité' : ''}`).join('\n');
          const dragAttr = id => `draggable="true" ondragstart="locDragStart(event, '${id}', '${r.id}', ${i})" ondragend="locDragEnd()"`;
          const inner = ids.length === 1
            ? `<div ${dragAttr(ids[0])} class="h-8 flex flex-col items-center justify-center text-white overflow-hidden cursor-grab" style="background:${courseColor(ids[0])}"><span class="text-[9px] font-bold leading-3">${escapeHtml(String(byCourse[ids[0]][0].code).replace(/[-\s]/g, '').slice(0, 6))}</span><span class="text-[8px] leading-3 opacity-90">${dayPartsText(byCourse[ids[0]])}</span></div>`
            : ids.map(id => `<div ${dragAttr(id)} class="h-3 text-[8px] leading-3 text-white font-bold overflow-hidden text-center cursor-grab" style="background:${courseColor(id)}">${escapeHtml(String(byCourse[id][0].code).replace(/[-\s]/g, '').slice(0, 5))} ${dayPartsText(byCourse[id])}</div>`).join('');
          body += `<td class="border-b border-r border-slate-200 p-0 cursor-pointer ${bad ? 'outline outline-2 outline-red-600 -outline-offset-2' : over ? 'outline outline-2 outline-amber-500 -outline-offset-2' : ''}" title="${escapeHtml(tip)}" onclick="locCellClick('${r.id}', ${i})">${inner}</td>`;
        }
        body += '</tr>';
      });
      body += '</tbody>';
      } else {
      const MONTHS_L = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
      const mSel = document.getElementById('lgMonth');
      const monthVals = Array.from({length: 12}, (_, i) => { const m = (8 + i) % 12, yr = i < 4 ? Y : Y + 1; return {v: `${yr}-${m}`, yr, m}; });
      let wantM = mSel.value;
      if (!monthVals.some(x => x.v === wantM)) {
        const cur = `${today.getFullYear()}-${today.getMonth()}`;
        wantM = monthVals.some(x => x.v === cur) ? cur : monthVals[0].v;
      }
      mSel.innerHTML = monthVals.map(x => `<option value="${x.v}"${x.v === wantM ? ' selected' : ''}>${MONTHS_L[x.m]} ${x.yr}</option>`).join('');
      mSel.value = wantM;
      const [myr, mmo] = wantM.split('-').map(Number);
      const days = [];
      for (let dt = new Date(myr, mmo, 1); dt.getMonth() === mmo; dt.setDate(dt.getDate() + 1)) if (dt.getDay() !== 0) days.push(new Date(dt));
      const dayCells = {};
      occ.entries.forEach(e => { if (e.date.getFullYear() === myr && e.date.getMonth() === mmo) { const k = e.roomId + '|' + dateKey(e.date); (dayCells[k] = dayCells[k] || []).push(e); } });
      window.__locDayCells = dayCells;
      const WD = ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam'];
      const todayKey = dateKey(today);
      head = `<thead class="sticky top-0 z-20"><tr><th class="sticky left-0 z-30 bg-[#0a3a60] text-white text-left px-2 py-1 min-w-[190px] border-r border-slate-500">Local · ${MONTHS_L[mmo]} ${myr}</th>` +
        days.map(d => { const k = dateKey(d), isT = k === todayKey; return `<th class="px-1 py-1 text-center min-w-[84px] ${isT ? 'bg-amber-400 text-slate-900' : (d.getDay() === 6 ? 'bg-[#1d5a8a] text-white' : 'bg-[#0a3a60] text-white')} ${d.getDay() === 1 ? 'border-l-2 border-l-white/70' : 'border-l border-l-slate-600'}"><div class="text-[9px] font-normal uppercase">${WD[d.getDay()]}</div><div class="text-sm font-bold leading-4">${d.getDate()}</div></th>`; }).join('') + '</tr></thead>';
      body = '<tbody>';
      let lastImpD = '';
      rooms.forEach(r => {
        if (r.implantation !== lastImpD) {
          lastImpD = r.implantation;
          body += `<tr><td class="bg-slate-300 py-1 z-10" colspan="${days.length + 1}"><span class="sticky left-0 inline-block px-2 font-bold text-slate-800">📍 ${escapeHtml(lastImpD)}</span></td></tr>`;
        }
        const mP = occ.entries.filter(e => e.roomId === r.id && e.date.getFullYear() === myr && e.date.getMonth() === mmo).reduce((a, e) => a + e.periods, 0);
        body += `<tr data-room="${r.id}"><td class="sticky left-0 z-10 bg-white px-2 py-1 border-b border-r border-slate-300 text-xs"><div><span class="font-bold text-sm">${escapeHtml(String(r.numero))}</span> <span class="text-slate-500">· ét. ${escapeHtml(String(r.etage || '–'))} · ${r.capacite} pl.</span>${r.tbi ? ' <span class="px-1 rounded bg-sky-100 text-sky-800 font-bold text-[9px]">TBI</span>' : ''}</div><div class="text-[10px] text-slate-500">${mP} périodes ce mois</div></td>`;
        days.forEach(d => {
          const k = dateKey(d);
          const list = dayCells[r.id + '|' + k] || [];
          const isT = k === todayKey;
          const base = `border-b ${d.getDay() === 1 ? 'border-l-2 border-l-slate-400' : 'border-l border-l-slate-200'} p-0 align-top ${isT ? 'bg-amber-50' : (d.getDay() === 6 ? 'bg-slate-50' : '')}`;
          const slots = ['M', 'A', 'S'].map(sl => {
            const inSlot = list.filter(e => e.dayparts.includes(sl));
            if (!inSlot.length) return `<div data-slot="${sl}" class="h-6 flex items-center px-1 text-[8px] text-slate-300 border-t border-slate-100">${sl}</div>`;
            const byC = {};
            inSlot.forEach(e => { (byC[e.courseId] = byC[e.courseId] || []).push(e); });
            const bad = inSlot.some(e => e.conflict.length), over = inSlot.some(e => e.over);
            return `<div data-slot="${sl}" class="h-6 flex border-t border-white ${bad ? 'outline outline-2 outline-red-600 -outline-offset-2' : over ? 'outline outline-2 outline-amber-500 -outline-offset-2' : ''}">` +
              Object.keys(byC).map(id => `<div draggable="true" ondragstart="locDragStart(event, '${id}', '${r.id}', '${k}', '${sl}')" ondragend="locDragEnd()" class="flex-1 min-w-0 flex items-center px-1 text-white font-bold text-[10px] overflow-hidden whitespace-nowrap cursor-grab" style="background:${courseColor(id)}" title="${escapeHtml(byC[id][0].code + ' - ' + byC[id][0].title + ' (' + byC[id].map(e => e.startTxt + '-' + e.endTxt).join(', ') + ')')}"><span class="text-[8px] opacity-70 mr-1">${sl}</span>${escapeHtml(String(byC[id][0].code).replace(/\s/g, ''))}</div>`).join('') + (bad ? '<span class="text-[10px] px-0.5 bg-red-600 text-white font-bold">⚠</span>' : '') + '</div>';
          }).join('');
          body += `<td data-day="${k}" class="${base} cursor-pointer" onclick="locDayClick('${r.id}', '${k}')">${slots}</td>`;
        });
        body += '</tr>';
      });
      body += '</tbody>';
      }

      const conflicts = occ.entries.filter(e => e.conflict.length);
      const nConf = Math.floor(conflicts.length / 2) || (conflicts.length ? 1 : 0);
      const overs = occ.entries.filter(e => e.over);
      const sum = [];
      const totP = occ.entries.reduce((a, e) => a + e.periods, 0);
      sum.push(`${occ.entries.length} séance(s) · ${totP} périodes`);
      if (occ.noRoom) sum.push(`<span class="text-amber-700 font-semibold">${occ.noRoom} séance(s) sans local (non affichées)</span>`);
      sum.push(nConf ? `<span class="text-red-700 font-bold">⚠ ${nConf} conflit(s) de local</span>` : '<span class="text-emerald-700 font-semibold">aucun conflit</span>');
      if (overs.length) sum.push(`<span class="text-amber-700 font-semibold">⚠ ${new Set(overs.map(e => e.courseId + e.roomId)).size} UE avec capacité dépassée</span>`);
      document.getElementById('lgSummary').innerHTML = sum.join(' · ');
      box.innerHTML = `<div class="border border-slate-300 rounded overflow-auto max-h-[62vh]"><table class="text-[10px] border-separate border-spacing-0">${head}${body}</table></div>`;
      document.getElementById('lgDetail').innerHTML = '<span class="text-slate-400">Cliquez sur une case pour le détail des séances. M = matin, A = après-midi, S = soir (vue jour : 3 lignes par jour). Contour rouge = conflit, orange = capacité dépassée. Glissez une UE : sur une autre ligne pour changer de local, sur un autre créneau (M/A/S) ou un autre jour pour déplacer la séance.</span>';

      // détail des conflits
      const seen = new Set(), lines = [];
      conflicts.forEach(e => e.conflict.forEach(o => {
        const key = [e.roomId, dateKey(e.date), [e.courseId + e.sessId, o.courseId + o.sessId].sort().join('~')].join('|');
        if (seen.has(key)) return; seen.add(key);
        const r = locaux.find(x => x.id === e.roomId);
        lines.push(`${fmtDM(e.date)} · ${r ? roomShort(r) : ''} · ${e.code} (${e.startTxt}-${e.endTxt}) ⟷ ${o.code} (${o.startTxt}-${o.endTxt})`);
      }));
      document.getElementById('lgConflicts').innerHTML = lines.length
        ? `<details class="mt-2 text-xs"><summary class="cursor-pointer font-bold text-red-700">Voir les ${lines.length} conflit(s)</summary><ul class="mt-1 space-y-0.5">${lines.slice(0, 200).map(l => `<li>${escapeHtml(l)}</li>`).join('')}</ul></details>` : '';
    }
    // ----- onglet « Horaire enseignant » (admins) : agenda de toutes les séances des UE d'un enseignant -----
    let lhAnchor = null;      // date de repère (une date de la semaine ou du mois affiché)
    let lhSelf = false;       // true : « Mon horaire » (enseignant connecté, uniquement ses propres UE)
    let lhMode = 'week';      // 'week' | 'month' | 'year'
    function teacherCourses(t) {
      if (lhSelf) return courses.filter(c => (sessionUser.courseIds || []).includes(c.id));
      const ids = new Set((Array.isArray(t.courseIds) ? t.courseIds : []).filter(id => courses.some(c => c.id === id)));
      const nom = locSearchNorm(t.nom), pre = locSearchNorm(t.prenom);
      if (nom) courses.forEach(c => {
        const e = locSearchNorm(c.enseignant);
        if (e && e.includes(nom) && (!pre || e.includes(pre))) ids.add(c.id);
      });
      return courses.filter(c => ids.has(c.id));
    }
    function teacherEntries(t) {
      const out = [];
      teacherCourses(t).forEach(c => {
        const p = (lhSelf ? myAgendaPayloads : locPayloads)[c.id];
        if (!p || !Array.isArray(p.sessions)) return;
        p.sessions.forEach(s => {
          const dd = parseDateInPayload(p, s.date);
          if (!dd) return;
          const exc = c.localSessions && c.localSessions[s.id];
          const r = locaux.find(x => x.id === ((exc && exc.id) || c.localId));
          const st = toMin(s.start, 480);
          out.push({courseId: c.id, code: c.codeUE || '', title: c.titre || c.intituleUE || '', date: new Date(dd.year, dd.month - 1, dd.day),
            start: st, end: Math.max(st + 30, toMin(s.end, st + 60)), startTxt: s.start || '', endTxt: s.end || '',
            room: r ? roomShort(r) : '', roomNum: r ? String(r.numero) : '', exc: !!(exc && exc.id), periods: sessionPeriods(s) || 0, note: s.note || ''});
        });
      });
      return out.sort((a, b) => a.date - b.date || a.start - b.start);
    }
    let myAgendaPayloads = {};
    async function openMyAgenda() {
      if (!sessionUser) return;
      lhSelf = true; lhAnchor = new Date();
      try { ensureLocauxSync(); } catch (e) { /* ignoré */ }
      document.getElementById('myAgendaModal').classList.remove('hidden');
      renderTeacherAgenda();
      const out = {};
      for (const c of teacherCourses(sessionUser)) {
        try { const p = await payloadOfCourse(c.id); if (p) out[c.id] = p; } catch (e) { /* ignoré */ }
      }
      myAgendaPayloads = out;
      if (lhSelf) {
        const ents = teacherEntries(sessionUser), mon = mondayOf(lhAnchor).getTime();
        if (ents.length && !ents.some(e => e.date.getTime() >= mon && e.date.getTime() < mon + 7 * 86400000)) {
          const t0 = new Date(); t0.setHours(0, 0, 0, 0);
          lhAnchor = (ents.find(e => e.date.getTime() >= t0.getTime()) || ents[ents.length - 1]).date;
        }
        renderTeacherAgenda();
      }
    }
    function closeMyAgenda() { document.getElementById('myAgendaModal').classList.add('hidden'); lhSelf = false; }
    async function openTeacherAgendaTab() {
      lhSelf = false;
      if (!teachersList.length) { try { await loadTeachers(); } catch (e) { /* ignoré */ } }
      renderTeacherSelect();
      renderTeacherAgenda();
    }
    function renderTeacherSelect() {
      const sel = document.getElementById('lhTeacher');
      if (!sel) return;
      const keep = sel.value;
      const q = locSearchNorm((document.getElementById('lhSearch') || {}).value || '');
      const list = teachersList.filter(t => t.actif !== false || t.email === keep).filter(t => {
        if (!q || t.email === keep) return true;
        const ues = teacherCourses(t).map(c => `${c.codeUE} ${c.titre || c.intituleUE || ''}`).join(' ');
        return locSearchNorm(`${teacherLabel(t)} ${t.email} ${ues}`).includes(q);
      });
      sel.innerHTML = `<option value="">${q ? `— ${list.filter(t => t.email !== keep).length} enseignant(s) trouvé(s) —` : '— choisissez un enseignant —'}</option>` +
        list.map(t => `<option value="${escapeHtml(t.email)}"${t.email === keep ? ' selected' : ''}>${escapeHtml(teacherLabel(t))} — ${teacherCourses(t).length} UE</option>`).join('');
      sel.value = list.some(t => t.email === keep) ? keep : '';
      // liste cliquable : un clic sur un enseignant ouvre son horaire (jour, semaine, mois, an)
      const box = document.getElementById('lhList');
      if (box) box.innerHTML = list.map(t => `<button onclick="lhPickTeacher(decodeURIComponent('${encodeURIComponent(t.email)}'))" class="px-2 py-1 rounded border text-xs font-semibold ${t.email === sel.value ? 'bg-[#0a3a60] text-white border-[#0a3a60]' : 'bg-white text-slate-700 border-slate-300 hover:bg-sky-50'}">${escapeHtml(teacherLabel(t))} <span class="${t.email === sel.value ? 'text-sky-200' : 'text-slate-400'} font-normal">${teacherCourses(t).length} UE</span></button>`).join('') || '<span class="text-slate-500 text-xs">Aucun enseignant trouvé.</span>';
    }
    function lhPickTeacher(email) {
      const sel = document.getElementById('lhTeacher'); if (!sel) return;
      sel.value = email; onTeacherPick(); renderTeacherSelect();
    }
    function onTeacherAgendaSearch(enter) {
      renderTeacherSelect();
      const sel = document.getElementById('lhTeacher');
      const opts = Array.from(sel.options).filter(o => o.value);
      const hit = opts.filter(o => o.value !== sel.dataset.cur);
      const pick = opts.length === 1 ? opts[0] : (enter && hit.length ? hit[0] : null);
      if (pick && sel.value !== pick.value) { sel.value = pick.value; }
      if (pick) onTeacherPick(); else renderTeacherAgenda();
    }
    function onTeacherPick() {
      const sel = document.getElementById('lhTeacher');
      sel.dataset.cur = sel.value;
      const t = teachersList.find(x => x.email === sel.value);
      lhAnchor = new Date();
      if (t) {   // se place sur la semaine en cours si elle contient des séances, sinon sur la prochaine séance (ou la dernière)
        const ents = teacherEntries(t);
        const mon = mondayOf(lhAnchor).getTime(), nxt = mon + 7 * 86400000;
        if (ents.length && !ents.some(e => e.date.getTime() >= mon && e.date.getTime() < nxt)) {
          const today0 = new Date(lhAnchor.getFullYear(), lhAnchor.getMonth(), lhAnchor.getDate()).getTime();
          const future = ents.find(e => e.date.getTime() >= today0);
          lhAnchor = (future || ents[ents.length - 1]).date;
        }
      }
      renderTeacherAgenda();
    }
    function openTeacherAgendaMenu() {
      openLocauxModal().then(() => showLocTab('teacher'));
    }
    function openTeacherSchedule(email) {
      closeTeachersModal();
      openLocauxModal().then(() => {
        showLocTab('teacher');
        const sel = document.getElementById('lhTeacher');
        document.getElementById('lhSearch').value = '';
        renderTeacherSelect();
        if (Array.from(sel.options).some(o => o.value === email)) { sel.value = email; onTeacherPick(); }
      });
    }
    function lhStep(n) {
      lhAnchor = lhAnchor || new Date();
      if (lhMode === 'month') lhAnchor = new Date(lhAnchor.getFullYear(), lhAnchor.getMonth() + n, 1);
      else if (lhMode === 'day') lhAnchor = new Date(lhAnchor.getFullYear(), lhAnchor.getMonth(), lhAnchor.getDate() + n);
      else lhAnchor = new Date(lhAnchor.getFullYear(), lhAnchor.getMonth(), lhAnchor.getDate() + 7 * n);
      renderTeacherAgenda();
    }
    function lhToday() { lhAnchor = new Date(); renderTeacherAgenda(); }
    function lhSetMode(m) { lhMode = m; renderTeacherAgenda(); }
    function lhModeBar() {
      return `<span class="inline-flex rounded overflow-hidden border border-[#0a3a60]">${[['day', 'Jour'], ['week', 'Semaine'], ['month', 'Mois'], ['year', 'An']].map(([k, l]) => `<button onclick="lhSetMode('${k}')" class="px-3 py-1 font-bold ${lhMode === k ? 'bg-[#0a3a60] text-white' : 'bg-white text-[#0a3a60] hover:bg-slate-100'}">${l}</button>`).join('')}</span>`;
    }
    // Vue année : le tableau annuel du modèle (une couleur + un numéro par UE, légende dessous), construit à partir des séances déjà encodées dans les UE
    function plYearSnapshotFromEntries(t, ucs, ents) {
      const used = ucs.filter(c => ents.some(e => e.courseId === c.id)).sort((a, b) => String(a.codeUE || '').localeCompare(String(b.codeUE || ''), 'fr', {numeric: true}));
      const courses = used.map((c, i) => {
        const times = {};
        ents.filter(e => e.courseId === c.id).forEach(e => { const dw = e.date.getDay(); if (dw >= 1 && dw <= 6) times[`${dw}|${e.startTxt}|${e.endTxt}`] = [dw, e.startTxt, e.endTxt]; });
        return {id: c.id, n: i + 1, codeUE: c.codeUE || '', titre: c.titre || c.intituleUE || '', section: c.section || '', bloc: c.bloc || '', periodes: c.periodes || '', times: Object.values(times)};
      });
      const occ = ents.map(e => [isoOf(e.date), e.courseId, e.start, e.end, e.note || '']);
      return {year: YEAR, email: String(t.email || '').toLowerCase(), name: teacherLabel(t), courses, occ, closed: plClosedForYear(), at: new Date().toISOString()};
    }
    function lhRenderYear(box, t, ucs, ents) {
      if (!calendarLoaded) { try { Promise.resolve(loadCalendar()).then(() => { if (lhMode === 'year') renderTeacherAgenda(); }); } catch (e) { /* ignoré */ } }
      const snap = plYearSnapshotFromEntries(t, ucs, ents);
      box.innerHTML = `<div class="flex flex-wrap items-center gap-2 mb-2">
          <span class="font-bold text-[#0a3a60] text-sm">Année scolaire ${escapeHtml(String(YEAR).replace('-', '/'))}</span>
          ${lhModeBar()}
          <button onclick="lhPrintYear()" class="px-3 py-1 bg-[#0a3a60] hover:bg-[#082d4a] text-white rounded font-bold">🖨 Ouvrir / enregistrer en PDF</button>
          <span class="ml-auto text-slate-600">${escapeHtml(teacherLabel(t))} · ${ents.length} séance(s) encodée(s)</span></div>
        <iframe id="lhYearFrame" title="Horaire annuel" class="w-full border border-slate-300 rounded bg-white" style="height:62vh"></iframe>
        <p class="mt-1 text-[11px] text-slate-500">Construit à partir des séances encodées dans les UE (mises à jour automatiquement). AM : avant 12h30 · PM : 12h30-17h · SOIR : dès 17h.</p>`;
      lhYearSnap = snap;
      document.getElementById('lhYearFrame').srcdoc = plYearDocument([snap]);
    }
    let lhYearSnap = null;
    function lhPrintYear() { if (lhYearSnap) plShowYear([lhYearSnap]); }
    function lhGoDay(key) {
      const [y, m, d] = key.split('-').map(Number);
      lhAnchor = new Date(y, m - 1, d); lhMode = 'week'; renderTeacherAgenda();
    }
    function renderTeacherAgenda() {
      const box = document.getElementById(lhSelf ? 'mhBody' : 'lhBody');
      if (!box) return;
      const sel = document.getElementById('lhTeacher');
      const t = lhSelf ? sessionUser : teachersList.find(x => x.email === (sel && sel.value));
      if (!t) { box.innerHTML = '<p class="text-xs text-slate-500 py-6 text-center">Choisissez un enseignant pour voir son horaire.</p>'; return; }
      const ucs = teacherCourses(t);
      if (!ucs.length) { box.innerHTML = `<p class="text-xs text-slate-500 border border-dashed border-slate-300 rounded p-3">Aucune UE n'est attribuée à ${escapeHtml(teacherLabel(t))}.</p>`; return; }
      const ents = teacherEntries(t);
      lhAnchor = lhAnchor || new Date();
      if (lhMode === 'year') { lhRenderYear(box, t, ucs, ents); return; }
      const MONTHS_L = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
      const WD = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'];
      const todayKey = dateKey(new Date());
      const tip = e => `${e.code} ${e.title}\n${fmtDM(e.date)} ${e.startTxt}-${e.endTxt}${e.periods ? ' (' + e.periods + ' p)' : ''}${e.room ? '\n' + e.room : '\nLocal non défini'}${e.note ? '\n📝 ' + e.note : ''}`;
      let label, grid, nShown;
      if (lhMode === 'month') {
        const y = lhAnchor.getFullYear(), m = lhAnchor.getMonth();
        label = `${MONTHS_L[m]} ${y}`;
        const first = mondayOf(new Date(y, m, 1));
        const byDay = {};
        ents.forEach(e => { (byDay[dateKey(e.date)] = byDay[dateKey(e.date)] || []).push(e); });
        let rows = '', cur = new Date(first);
        nShown = ents.filter(e => e.date.getFullYear() === y && e.date.getMonth() === m).length;
        for (let w = 0; w < 6; w++) {
          if (w >= 5 && cur.getMonth() !== m) break;
          let tds = '';
          for (let i = 0; i < 7; i++) {
            const k = dateKey(cur), list = byDay[k] || [], inM = cur.getMonth() === m;
            tds += `<td onclick="lhGoDay('${k}')" class="align-top border border-slate-200 p-1 cursor-pointer min-w-[110px] h-24 ${inM ? (k === todayKey ? 'bg-amber-50' : 'bg-white') : 'bg-slate-100 text-slate-400'}">
              <div class="text-[10px] font-bold ${k === todayKey ? 'text-amber-700' : ''}">${cur.getDate()}</div>` +
              list.slice(0, 3).map(e => `<div title="${escapeHtml(tip(e))}" class="mt-0.5 px-1 rounded text-[9px] leading-4 text-white truncate" style="background:${courseColor(e.courseId)}">${escapeHtml(e.startTxt)} ${escapeHtml(e.code)}${e.roomNum ? ' · ' + escapeHtml(e.roomNum) : ''}</div>${e.note ? `<div class="text-[9px] leading-tight italic text-orange-900 truncate" title="${escapeHtml(e.note)}">– ${escapeHtml(e.note)}</div>` : ''}`).join('') +
              (list.length > 3 ? `<div class="text-[9px] text-slate-500">+ ${list.length - 3} autre(s)</div>` : '') + '</td>';
            cur.setDate(cur.getDate() + 1);
          }
          rows += `<tr>${tds}</tr>`;
        }
        grid = `<div class="border border-slate-300 rounded overflow-auto max-h-[62vh]"><table class="w-full text-xs border-collapse"><thead class="bg-[#0a3a60] text-white"><tr>${WD.map(d => `<th class="px-1 py-1 text-center">${d}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
      } else {
        const isDay = lhMode === 'day';
        const mon = isDay ? new Date(lhAnchor.getFullYear(), lhAnchor.getMonth(), lhAnchor.getDate()) : mondayOf(lhAnchor), sun = new Date(mon); sun.setDate(sun.getDate() + (isDay ? 0 : 6));
        label = isDay ? `${['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'][mon.getDay()]} ${fmtDM(mon)}/${mon.getFullYear()}` : `Semaine du ${fmtDM(mon)}/${mon.getFullYear()} au ${fmtDM(sun)}/${sun.getFullYear()}`;
        const days = Array.from({length: isDay ? 1 : 7}, (_, i) => { const d = new Date(mon); d.setDate(d.getDate() + i); return d; });
        const wk = ents.filter(e => e.date >= mon && e.date <= sun);
        nShown = wk.length;
        const showSun = wk.some(e => e.date.getDay() === 0);
        const cols = isDay ? days : days.slice(0, showSun ? 7 : 6);
        const h0 = Math.min(8, ...wk.map(e => Math.floor(e.start / 60))), h1 = Math.max(20, ...wk.map(e => Math.ceil(e.end / 60)));
        const PX = 46, H = (h1 - h0) * PX;
        const hours = Array.from({length: h1 - h0}, (_, i) => `<div class="text-[10px] text-slate-500 text-right pr-1 border-t border-slate-200" style="height:${PX}px">${String(h0 + i).padStart(2, '0')}:00</div>`).join('');
        const colHtml = cols.map(d => {
          const k = dateKey(d);
          const list = wk.filter(e => dateKey(e.date) === k).sort((a, b) => a.start - b.start || a.end - b.end);
          // colonnes côte à côte pour les séances qui se chevauchent
          let clusterEnd = -1, cluster = [];
          const place = () => { const n = Math.max(...cluster.map(c => c.col)) + 1; cluster.forEach(c => { c.n = n; }); cluster = []; };
          list.forEach(e => {
            if (cluster.length && e.start >= clusterEnd) { place(); clusterEnd = -1; }
            const used = cluster.filter(c => c.e.end > e.start).map(c => c.col);
            let col = 0; while (used.includes(col)) col++;
            cluster.push({e, col}); clusterEnd = Math.max(clusterEnd, e.end);
            e._c = cluster[cluster.length - 1];
          });
          if (cluster.length) place();
          const blocks = list.map(e => {
            const c = e._c, bad = c.n > 1;
            return `<div title="${escapeHtml(tip(e) + (bad ? '\n⚠ Chevauchement avec une autre séance' : ''))}" class="absolute rounded text-white overflow-hidden px-1 py-0.5 shadow ${bad ? 'outline outline-2 outline-red-600' : ''}" style="top:${(e.start - h0 * 60) / 60 * PX}px;height:${Math.max(22, (e.end - e.start) / 60 * PX - 2)}px;left:calc(${c.col / c.n * 100}% + 1px);width:calc(${100 / c.n}% - 2px);background:${courseColor(e.courseId)}">
              <div class="text-[10px] font-bold leading-tight">${escapeHtml(e.startTxt)}-${escapeHtml(e.endTxt)} ${escapeHtml(e.code)}</div>
              <div class="text-[9px] leading-tight truncate">${escapeHtml(e.title)}</div>
              <div class="text-[9px] leading-tight font-semibold ${e.exc ? 'text-yellow-200' : ''}">${e.room ? '📍 ' + escapeHtml(e.room) : 'local ?'}</div>${e.note ? `<div class="text-[9px] leading-tight italic">– ${escapeHtml(e.note)}</div>` : ''}</div>`;
          }).join('');
          return `<div class="flex-1 min-w-[120px] border-l border-slate-300"><div class="text-center text-[11px] font-bold py-1 ${k === todayKey ? 'bg-amber-400 text-slate-900' : 'bg-[#0a3a60] text-white'}">${WD[(d.getDay() + 6) % 7]} ${fmtDM(d)}</div>
            <div class="relative" style="height:${H}px;background-image:repeating-linear-gradient(to bottom,#e2e8f0 0,#e2e8f0 1px,transparent 1px,transparent ${PX}px)">${blocks}</div></div>`;
        }).join('');
        grid = `<div class="border border-slate-300 rounded overflow-auto max-h-[62vh]"><div class="flex ${lhMode === 'day' ? '' : 'min-w-[820px]'}"><div class="w-12 shrink-0"><div class="py-1 text-[11px]">&nbsp;</div>${hours}</div>${colHtml}</div></div>`;
      }
      const legend = ucs.map(c => {
        const n = ents.filter(e => e.courseId === c.id).length;
        const nt = {};
        ents.filter(e => e.courseId === c.id && e.note).forEach(e => { (nt[e.note] = nt[e.note] || []).push(e.date); });
        const noteLines = Object.keys(nt).map(txt => { const ds = nt[txt].slice().sort((a, b) => a - b); const dtxt = ds.length > 6 ? `${ds.length} séances du ${fmtDM(ds[0])} au ${fmtDM(ds[ds.length - 1])}` : (ds.length === 1 ? 'le ' : 'les ') + ds.map(fmtDM).join(', '); return `<div class="ml-5 text-orange-900">– <strong>${escapeHtml(txt)}</strong> ${escapeHtml(dtxt)}</div>`; }).join('');
        return `<div class="mr-3"><span class="inline-flex items-center gap-1"><span class="inline-block w-3 h-3 rounded" style="background:${courseColor(c.id)}"></span><strong>${escapeHtml(c.codeUE || '')}</strong> ${escapeHtml(c.titre || c.intituleUE || '')} <span class="text-slate-500">(${n} séance${n > 1 ? 's' : ''})</span></span>${noteLines}</div>`;
      }).join('');
      const sansSeance = ucs.filter(c => !ents.some(e => e.courseId === c.id));
      box.innerHTML = `<div class="flex flex-wrap items-center gap-2 mb-2">
          <button onclick="lhStep(-1)" class="px-2 py-1 border border-slate-300 rounded hover:bg-slate-100 font-bold" title="Précédent">‹</button>
          <button onclick="lhToday()" class="px-2 py-1 border border-slate-300 rounded hover:bg-slate-100 font-semibold">Aujourd'hui</button>
          <button onclick="lhStep(1)" class="px-2 py-1 border border-slate-300 rounded hover:bg-slate-100 font-bold" title="Suivant">›</button>
          <span class="font-bold text-[#0a3a60] text-sm">${escapeHtml(label)}</span>
          ${lhModeBar()}
          <span class="ml-auto text-slate-600">${escapeHtml(teacherLabel(t))} · ${nShown} séance(s) affichée(s) · ${ents.length} au total</span></div>
        ${grid}
        <div class="mt-2 leading-6">${legend}</div>
        ${sansSeance.length ? `<p class="mt-1 text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">Aucune séance encodée pour : ${sansSeance.map(c => escapeHtml(c.codeUE || c.titre || '')).join(', ')}.</p>` : ''}
        <p class="mt-1 text-[11px] text-slate-500">Lecture seule. Survolez une séance pour le détail ; en vue mois, cliquez sur un jour pour ouvrir sa semaine. Séances en contour rouge : chevauchement d'horaire. 📍 en jaune : local différent de celui de l'UE.</p>`;
    }
    function lgMonthStep(n) {
      const sel = document.getElementById('lgMonth');
      const i = sel.selectedIndex + n;
      if (i >= 0 && i < sel.options.length) { sel.selectedIndex = i; renderLocAgenda(); }
    }
    function locCellClick(roomId, wi) { showLocDetail(roomId, (window.__locCells || {})[roomId + '|' + wi] || [], 'cette semaine'); }
    function locDayClick(roomId, key) { showLocDetail(roomId, (window.__locDayCells || {})[roomId + '|' + key] || [], 'ce jour'); }
    function showLocDetail(roomId, list, when) {
      const r = locaux.find(x => x.id === roomId);
      document.getElementById('lgDetail').innerHTML = `<div class="font-bold text-[#0a3a60] mb-1">${r ? escapeHtml(roomLong(r)) : ''} <span class="font-semibold text-slate-600">— ${list.length} séance(s), ${list.reduce((a, e) => a + e.periods, 0)} périodes ${when}</span></div>` +
        list.slice().sort((a, b) => a.date - b.date || a.start - b.start).map(e =>
          `<div class="flex items-center gap-2 py-0.5"><span class="inline-block w-3 h-3 rounded" style="background:${courseColor(e.courseId)}"></span>
           <span class="font-semibold">${fmtDM(e.date)} ${escapeHtml(e.startTxt)}-${escapeHtml(e.endTxt)} (${dayPartsText([e], true)}, ${e.periods} p)</span>
           <span>${escapeHtml(e.code)} - ${escapeHtml(e.title)}</span><span class="text-slate-500">(${escapeHtml(e.teacher || '')}, ${e.students} étud.)</span>
           ${e.conflict.length ? '<span class="px-1 rounded bg-red-100 text-red-700 font-bold">⚠ conflit</span>' : ''}${e.over ? '<span class="px-1 rounded bg-amber-100 text-amber-800 font-bold">⚠ capacité</span>' : ''}</div>`).join('');
    }


    // ----- glisser-déposer d'une UE vers un autre local -----
    let locDrag = null, locMoveCtx = null;
    function locDragStart(ev, courseId, roomId, wi, slot) {
      locDrag = {courseId, roomId, wi, slot: slot || ''};
      try { ev.dataTransfer.setData('text/plain', courseId); ev.dataTransfer.effectAllowed = 'move'; } catch (e) { /* ignoré */ }
    }
    function locDragEnd() {
      locDrag = null;
      document.querySelectorAll('#lgBody .loc-drop, #lgBody .loc-drop-slot').forEach(x => x.classList.remove('loc-drop', 'loc-drop-slot'));
    }
    function locDragOver(ev) {
      if (!locDrag) return;
      const tr = ev.target.closest && ev.target.closest('tr[data-room]');
      if (!tr) return;
      ev.preventDefault();
      document.querySelectorAll('#lgBody .loc-drop, #lgBody .loc-drop-slot').forEach(x => x.classList.remove('loc-drop', 'loc-drop-slot'));
      const slotEl = locDrag.slot ? ev.target.closest('[data-slot]') : null;
      if (slotEl) slotEl.classList.add('loc-drop-slot'); else tr.classList.add('loc-drop');
    }
    function locDrop(ev) {
      if (!locDrag) return;
      const tr = ev.target.closest && ev.target.closest('tr[data-room]');
      const slotEl = locDrag.slot ? ev.target.closest('[data-slot]') : null;
      const td = ev.target.closest && ev.target.closest('td[data-day]');
      ev.preventDefault();
      const d = locDrag;
      locDragEnd();
      if (!tr) return;
      if (slotEl && td) {
        const sameDay = td.dataset.day === d.wi, sameSlot = slotEl.dataset.slot === d.slot;
        if (sameDay && sameSlot) { if (tr.dataset.room !== d.roomId) askLocMove(d, tr.dataset.room); return; }
        askLocTimeMove(d, tr.dataset.room, td.dataset.day, slotEl.dataset.slot);
        return;
      }
      if (tr.dataset.room === d.roomId) return;
      askLocMove(d, tr.dataset.room);
    }

    // ----- déplacement d'une séance dans le temps (autre moment de la journée, autre jour) -----
    const SLOT_DEFAULT_START = {M: '09:00', A: '13:30', S: '17:30'};
    function minToHHMM(m) { m = Math.max(0, Math.min(1439, m)); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }
    function sessionDateFmt(oldStr, p, isoDate) {
      // garde le format d'origine (jj/mm ou jj/mm/aaaa) ; ajoute l'année si elle ne se déduit pas de l'année académique
      const [y, m, dd] = isoDate.split('-').map(Number);
      const short = `${String(dd).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
      const hadYear = /\d{1,2}\/\d{1,2}\/\d{2,4}/.test(String(oldStr || ''));
      if (!hadYear) {
        const chk = parseDateInPayload(p, short);
        if (chk && chk.year === y) return short;
      }
      return `${short}/${y}`;
    }
    function askLocTimeMove(d, targetRoom, targetDay, slot) {
      const c = courses.find(x => x.id === d.courseId), room = locaux.find(r => r.id === targetRoom);
      const e = dragEntries(d).filter(x => x.dayparts.includes(d.slot))[0];
      if (!c || !room || !e) return;
      const dur = Math.max(50, e.end - e.start);
      const st0 = SLOT_DEFAULT_START[slot] || '09:00';
      locMoveCtx = {time: true, d, e, dur};
      const roomOpts = roomOptionsHtml(targetRoom, '—').replace(/<option value="">[^<]*<\/option>/, '');
      document.getElementById('lgMoveBody').innerHTML = `
        <div class="font-bold text-[#0a3a60] mb-1">Déplacer la séance de ${escapeHtml(c.codeUE)}</div>
        <div class="text-slate-500 mb-2">Actuellement : ${fmtDM(e.date)} ${escapeHtml(e.startTxt)}-${escapeHtml(e.endTxt)} (${dayPartsText([e], true)})</div>
        <div class="grid grid-cols-3 gap-2 mb-2">
          <label class="col-span-3 font-semibold text-slate-600">Date<input type="date" id="lmDate" value="${targetDay}" onchange="checkLocTimeMove()" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1 font-normal"></label>
          <label class="font-semibold text-slate-600">Début<input type="time" id="lmStart" value="${st0}" oninput="lmStartChanged()" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1 font-normal"></label>
          <label class="font-semibold text-slate-600">Fin<input type="time" id="lmEnd" value="${minToHHMM(toMin(st0, 540) + dur)}" oninput="checkLocTimeMove()" class="mt-0.5 w-full border border-slate-300 rounded px-2 py-1 font-normal"></label>
          <label class="font-semibold text-slate-600">Local<select id="lmRoom" onchange="checkLocTimeMove()" class="mt-0.5 w-full border border-slate-300 rounded px-1 py-1 font-normal">${roomOpts}</select></label>
        </div>
        <div class="text-[11px] text-slate-500 mb-2">Seule cette séance est modifiée (date et horaire dans le registre du cours). Les présences déjà encodées sont conservées.</div>
        <div id="lmWarn" class="mb-2 space-y-1"></div>
        <div class="flex gap-2"><button onclick="doLocTimeMove()" class="px-3 py-1.5 font-bold bg-[#0a3a60] text-white hover:bg-blue-900 rounded">Déplacer la séance</button>
        <button onclick="closeLocMove()" class="px-3 py-1 border border-slate-300 rounded hover:bg-slate-100">Annuler</button></div>`;
      document.getElementById('lgMoveDlg').classList.remove('hidden');
      checkLocTimeMove();
    }
    function lmStartChanged() {
      const st = toMin(document.getElementById('lmStart').value, null);
      if (st !== null && locMoveCtx) document.getElementById('lmEnd').value = minToHHMM(st + locMoveCtx.dur);
      checkLocTimeMove();
    }
    function readLocTimeMove() {
      const {d, e} = locMoveCtx;
      const c = courses.find(x => x.id === d.courseId);
      const p = locPayloads[d.courseId];
      const iso = document.getElementById('lmDate').value;
      const start = document.getElementById('lmStart').value, end = document.getElementById('lmEnd').value;
      const roomId = document.getElementById('lmRoom').value;
      if (!iso || !start || !end || toMin(end, 0) <= toMin(start, 0)) return null;
      const old = (p.sessions.find(x => x.id === e.sessId) || {}).date;
      const ls = Object.assign({}, c.localSessions || {});
      const room = locaux.find(r => r.id === roomId);
      if (!room || roomId === c.localId) delete ls[e.sessId];
      else ls[e.sessId] = {id: room.id, label: roomShort(room), num: room.numero};
      return {c, p, iso, start, end, date: sessionDateFmt(old, p, iso), patch: {localSessions: ls}};
    }
    function checkLocTimeMove() {
      const warn = document.getElementById('lmWarn');
      const r = locMoveCtx && locMoveCtx.time ? readLocTimeMove() : null;
      if (!r) { warn.innerHTML = '<div class="text-xs font-semibold text-red-700">Vérifiez la date et les heures (fin après début).</div>'; return; }
      const occ = computeOccupancy(locPayloads, {id: r.c.id, patch: r.patch, sess: {id: locMoveCtx.e.sessId, date: r.date, start: r.start, end: r.end}});
      const me = occ.entries.find(x => x.courseId === r.c.id && x.sessId === locMoveCtx.e.sessId);
      const msgs = [];
      if (me && me.conflict.length) msgs.push(`⚠ Local déjà occupé à ce moment par ${[...new Set(me.conflict.map(o => o.code))].join(', ')}.`);
      if (me && me.over) msgs.push(`⚠ Capacité dépassée : ${me.students} étudiants pour ${(locaux.find(x => x.id === me.roomId) || {}).capacite} places.`);
      warn.innerHTML = msgs.length ? msgs.map(m => `<div class="text-xs font-semibold text-amber-800 bg-amber-100 border border-amber-300 rounded px-2 py-1">${escapeHtml(m)}</div>`).join('')
        : '<div class="text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2 py-1">✔ Aucun conflit d\'horaire ni de capacité.</div>';
    }
    async function doLocTimeMove() {
      if (!locMoveCtx || !locMoveCtx.time) return;
      const r = readLocTimeMove();
      if (!r) return;
      const sessId = locMoveCtx.e.sessId, courseId = r.c.id;
      closeLocMove();
      await updateSessionInRegistre(courseId, sessId, {date: r.date, start: r.start, end: r.end});
      const sess = ((locPayloads[courseId] || {}).sessions || []).find(x => x.id === sessId);
      if (sess) Object.assign(sess, {date: r.date, start: r.start, end: r.end});
      upsertCourse(Object.assign({}, r.c, r.patch));
      renderLocAgenda();
    }
    // Modifie date / horaire d'une séance dans le registre d'un cours (cours ouvert : via la sauvegarde habituelle)
    async function updateSessionInRegistre(courseId, sessId, change) {
      if (courseId === currentCourseId) {
        const s0 = sessions.find(x => x.id === sessId);
        if (s0) { Object.assign(s0, change); saveToStorage(); renderTable(); }
        return;
      }
      const apply = payload => {
        const s0 = (payload.sessions || []).find(x => x.id === sessId);
        if (!s0) return null;
        Object.assign(s0, change);
        payload.savedAt = new Date().toISOString();
        return payload;
      };
      let payload = null;
      if (db) {
        const ref = yc(REMOTE_COLLECTION).doc(courseId);
        try {
          await db.runTransaction(async tx => {
            const snap = await tx.get(ref);
            if (!snap.exists) return;
            const x = snap.data();
            const pl = apply(typeof x.data === 'string' ? JSON.parse(x.data) : x.data);
            if (!pl) return;
            payload = pl;
            tx.set(ref, {data: JSON.stringify(pl), savedAt: pl.savedAt, codeUE: (pl.adminMetadata && pl.adminMetadata.codeUE) || x.codeUE || "", courseTitle: pl.courseTitle || x.courseTitle || ""});
          });
        } catch (err) { console.warn("Déplacement de séance : écriture Firestore impossible", err); alert("La séance n'a pas pu être modifiée en ligne (droits ou connexion)."); }
      }
      try {
        const raw = localStorage.getItem(storageKeyFor(courseId));
        const lp = payload || (raw ? apply(JSON.parse(raw)) : null);
        if (payload) storeOnlineCopy(courseId, lp); else if (lp && !db) localStorage.setItem(storageKeyFor(courseId), JSON.stringify(lp));
      } catch (e) { /* ignoré */ }
      ficheCache = {at: 0, payloads: null, online: false};
    }
    function dragEntries(d) {
      const m = typeof d.wi === 'string' ? window.__locDayCells : window.__locCells;
      return ((m || {})[d.roomId + '|' + d.wi] || []).filter(e => e.courseId === d.courseId);
    }
    function patchMoveWeek(c, d, target) {
      const ls = Object.assign({}, c.localSessions || {});
      const room = locaux.find(r => r.id === target);
      dragEntries(d).forEach(e => {
        if (target === c.localId) delete ls[e.sessId];
        else ls[e.sessId] = {id: room.id, label: roomShort(room), num: room.numero};
      });
      return {localSessions: ls};
    }
    function patchMoveAll(c, target) {
      const room = locaux.find(r => r.id === target);
      return {localId: room.id, localLabel: roomShort(room), localSessions: {}};
    }
    function moveWarnHtml(c, patch, onlySess) {
      const occ = computeOccupancy(locPayloads, {id: c.id, patch});
      const mine = occ.entries.filter(e => e.courseId === c.id && (!onlySess || onlySess.includes(e.sessId)));
      const nC = mine.filter(e => e.conflict.length).length;
      const cap = mine.some(e => e.over);
      if (!nC && !cap) return '<span class="text-emerald-700">✔ aucun conflit</span>';
      return (nC ? `<span class="text-red-700 font-bold">⚠ ${nC} séance(s) en conflit</span> ` : '') + (cap ? '<span class="text-amber-700 font-bold">⚠ capacité dépassée</span>' : '');
    }
    function askLocMove(d, target) {
      const c = courses.find(x => x.id === d.courseId), room = locaux.find(r => r.id === target);
      if (!c || !room) return;
      const nWeek = dragEntries(d).length;
      locMoveCtx = {d, target};
      document.getElementById('lgMoveBody').innerHTML = `
        <div class="font-bold text-[#0a3a60] mb-2">Déplacer ${escapeHtml(c.codeUE)} vers ${escapeHtml(roomLong(room))}</div>
        <button onclick="doLocMove('week')" class="block w-full text-left border border-slate-300 rounded px-3 py-2 mb-2 hover:bg-sky-50"><span class="font-bold">${typeof d.wi === 'string' ? 'Ce jour seulement' : 'Cette semaine seulement'}</span> <span class="text-slate-500">(${nWeek} séance(s))</span><br>${moveWarnHtml(c, patchMoveWeek(c, d, target), dragEntries(d).map(e => e.sessId))}</button>
        <button onclick="doLocMove('all')" class="block w-full text-left border border-slate-300 rounded px-3 py-2 mb-2 hover:bg-sky-50"><span class="font-bold">Toute l'UE</span> <span class="text-slate-500">(toutes les séances, ce local devient le local par défaut)</span><br>${moveWarnHtml(c, patchMoveAll(c, target))}</button>
        <button onclick="closeLocMove()" class="px-3 py-1 border border-slate-300 rounded hover:bg-slate-100">Annuler</button>`;
      document.getElementById('lgMoveDlg').classList.remove('hidden');
    }
    function closeLocMove() { document.getElementById('lgMoveDlg').classList.add('hidden'); locMoveCtx = null; }
    function doLocMove(mode) {
      if (!locMoveCtx) return;
      const {d, target} = locMoveCtx;
      const c = courses.find(x => x.id === d.courseId);
      if (!c) return closeLocMove();
      const patch = mode === 'all' ? patchMoveAll(c, target) : patchMoveWeek(c, d, target);
      closeLocMove();
      upsertCourse(Object.assign({}, c, patch));
      renderLocAgenda();
    }

