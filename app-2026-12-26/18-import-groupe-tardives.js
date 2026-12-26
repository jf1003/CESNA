    // -------------------------------------------------------------
    // IMPORT GROUPÉ DES ÉTUDIANTS (admins) : plusieurs fichiers Excel (.xls/.xlsx) d'un coup, un par UE
    //  - lit uniquement la 1re feuille « liste d'étudiants » (NoInit = matricule, NomEtud, PréEtud)
    //  - l'UE est déduite du numéro dans le nom du fichier (Etudiants_410.xls → UE 410-…) ; sinon choix manuel
    //  - AUCUN étudiant n'est jamais supprimé ; présences et points ne sont pas touchés
    //  - aperçu obligatoire avant d'écrire, sauvegarde JSON téléchargée automatiquement avant l'application
    // -------------------------------------------------------------
    let bulkItems = [];
    let bulkPayloads = {};
    let bulkBusy = false;

    function openBulkModal() {
      if (roBlock()) return;
      if (!isLoggedAdmin()) return;
      bulkItems = [];
      document.getElementById('bulkModal').classList.remove('hidden');
      renderBulk();
    }
    function closeBulkModal() { document.getElementById('bulkModal').classList.add('hidden'); }

    // Détecte les colonnes (insensible aux accents / majuscules) : matricule = NoInit | Matricule, nom = NomEtud | Nom, prénom = PréEtud | Prénom
    function parseStudentSheetRows(rows) {
      const k = c => normKey(c).replace(/ /g, '');
      let hdr = -1, cMat = -1, cNom = -1, cPre = -1, matExplicit = false;
      for (let r = 0; r < Math.min(rows.length, 15) && hdr < 0; r++) {
        let m = -1, n = -1, p = -1, mx = false;
        (rows[r] || []).forEach((cell, i) => {
          const v = k(cell);
          if (v === 'matricule' || v === 'noinit' || v === 'matriculeetudiant') { m = i; mx = true; }
          else if ((v === 'n' || v === 'no' || v === 'id' || v === 'ndeletudiant') && !mx && m < 0) m = i;
          if (v === 'nom' || v === 'nometud' || v === 'nomdefamille') n = i;
          if (v === 'prenom' || v === 'preetud' || v === 'prenometud') p = i;
        });
        if (n >= 0) { hdr = r; cMat = m; cNom = n; cPre = p >= 0 ? p : n + 1; matExplicit = mx; }
      }
      if (hdr < 0) return null;
      const out = [];
      for (let r = hdr + 1; r < rows.length; r++) {
        const row = rows[r] || [];
        const nom = String(row[cNom] || '').trim(), prenom = String(row[cPre] || '').trim();
        const matricule = cMat >= 0 ? String(row[cMat] || '').trim() : '';
        if (!nom || /^total/i.test(nom)) continue;
        out.push({nom, prenom, matricule});
      }
      return {rows: out, hasMatricule: cMat >= 0, matExplicit};
    }
    function readStudentWorkbook(buf) {
      const wb = XLSX.read(new Uint8Array(buf), {type: 'array'});
      // feuille de la liste d'étudiants : on évite la feuille « Inscriptions » (adresses, n° national… : jamais lue)
      const name = wb.SheetNames.find(n => /etudiants/i.test(n) && !/inscri/i.test(n)) || wb.SheetNames[0];
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], {header: 1, defval: ''});
      const res = parseStudentSheetRows(rows);
      return res ? Object.assign(res, {sheet: name}) : null;
    }
    function guessCourseFromFilename(fname) {
      const m = String(fname).replace(/\.[^.]+$/, '').match(/(\d{2,4})(?!.*\d)/);
      if (!m) return '';
      const cands = courses.filter(c => String(c.codeUE || '').split('-')[0].trim() === m[1]);
      return cands.length === 1 ? cands[0].id : '';
    }

    async function bulkAddFiles(fileList) {
      if (bulkBusy) return;
      const files = Array.from(fileList || []).filter(isSpreadsheetFile);
      if (!files.length) { alert("Déposez des fichiers Excel (.xls, .xlsx) ou .csv."); return; }
      bulkBusy = true;
      try {
        for (const f of files) {
          let parsed = null, error = '';
          try { parsed = readStudentWorkbook(await f.arrayBuffer()); if (!parsed) error = "colonnes Nom / Prénom introuvables"; }
          catch (e) { error = "fichier illisible"; }
          const item = {name: f.name, error, rows: parsed ? parsed.rows : [], hasMatricule: !!(parsed && parsed.hasMatricule), sheet: parsed ? parsed.sheet : '', courseId: guessCourseFromFilename(f.name), plan: null};
          const dup = bulkItems.findIndex(x => x.name === f.name);
          if (dup >= 0) bulkItems[dup] = item; else bulkItems.push(item);
        }
        renderBulk('Lecture des registres…');
        try { bulkPayloads = await fetchAllPayloads(true); } catch (e) { bulkPayloads = {}; }
        bulkItems.forEach(it => bulkPlan(it));
      } finally { bulkBusy = false; }
      renderBulk();
    }

    function bulkExisting(courseId) {
      if (courseId === currentCourseId) return students;
      const p = bulkPayloads[courseId];
      return p && Array.isArray(p.students) ? p.students : [];
    }
    function nomKeyOf(s) { return normKey(s.nom || '').split(' ').filter(Boolean).sort().join(' '); }
    function preWords(s) { return new Set(normKey(s.prenom || '').split(' ').filter(Boolean)); }
    function isSubset(a, b) { for (const x of a) if (!b.has(x)) return false; return true; }

    // Compare une ligne du fichier à la liste existante : same | update | conflict | probable | new
    function classifyRow(list, r) {
      const ex = list.find(s => sameStudent(s, r));
      if (ex) return (matKey(r) && !matKey(ex)) ? {st: 'update', target: ex.id} : {st: 'same', target: ex.id};
      const conf = list.find(s => matKey(s) && matKey(r) && nameKey(s) === nameKey(r));
      if (conf) return {st: 'conflict', target: conf.id};
      const nk = nomKeyOf(r), pr = preWords(r);
      if (pr.size) {
        const prob = list.find(s => nomKeyOf(s) === nk && !(matKey(s) && matKey(r)) && (() => { const ps = preWords(s); return ps.size && (isSubset(ps, pr) || isSubset(pr, ps)); })());
        if (prob) return {st: 'probable', target: prob.id};
      }
      return {st: 'new', target: ''};
    }
    function bulkPlan(it) {
      if (it.error || !it.courseId) { it.plan = null; return; }
      const list = bulkExisting(it.courseId);
      const used = new Set();
      it.plan = it.rows.map(r => {
        const c = classifyRow(list, r);
        if (c.target) used.add(c.target);
        const action = {same: 'none', update: 'apply', probable: 'merge', conflict: 'skip', new: 'add'}[c.st];
        return {r, st: c.st, target: c.target, action};
      });
      it.absent = list.filter(s => !used.has(s.id)).length;
      it.existing = list.length;
    }
    function bulkSetCourse(i, courseId) { bulkItems[i].courseId = courseId; bulkPlan(bulkItems[i]); renderBulk(); }
    function bulkSetAction(i, j, action) { bulkItems[i].plan[j].action = action; renderBulk(true); }
    function bulkRemove(i) { bulkItems.splice(i, 1); renderBulk(); }

    function renderBulk(msg) {
      const box = document.getElementById('bulkBody');
      if (!box) return;
      if (msg) { box.innerHTML = `<p class="text-xs text-slate-500 py-6 text-center">${escapeHtml(msg)}</p>`; return; }
      const openSet = new Set(Array.from(box.querySelectorAll('details[open]')).map(d => d.dataset.i));
      if (!bulkItems.length) {
        box.innerHTML = '<p class="text-xs text-slate-500 py-6 text-center">Déposez ici vos fichiers Excel d\'étudiants (un par UE, plusieurs à la fois).</p>';
        document.getElementById('bulkApplyBtn').disabled = true;
        return;
      }
      const courseOpts = sel => '<option value="">— choisir l\'UE —</option>' + sortedCourses().map(c => `<option value="${c.id}"${c.id === sel ? ' selected' : ''}>${escapeHtml(c.codeUE + ' - ' + (c.titre || c.intituleUE))}</option>`).join('');
      let total = {add: 0, apply: 0};
      box.innerHTML = bulkItems.map((it, i) => {
        const head = `<div class="flex flex-wrap items-center gap-2 mb-1"><span class="font-bold">${escapeHtml(it.name)}</span>
          <select onchange="bulkSetCourse(${i}, this.value)" class="border border-slate-300 rounded px-1 py-0.5 text-xs max-w-xs bg-white">${courseOpts(it.courseId)}</select>
          <button onclick="bulkRemove(${i})" class="ml-auto text-rose-600 hover:bg-rose-50 rounded px-1.5" title="Retirer ce fichier">✕</button></div>`;
        if (it.error) return `<div class="border border-red-300 bg-red-50 rounded p-2 mb-2">${head}<div class="text-red-700 font-semibold">⚠ ${escapeHtml(it.error)} : fichier ignoré.</div></div>`;
        if (!it.courseId) return `<div class="border border-amber-300 bg-amber-50 rounded p-2 mb-2">${head}<div class="text-amber-800 font-semibold">${it.rows.length} étudiant(s) lus. Choisissez l'UE correspondante (non reconnue d'après le nom du fichier).</div></div>`;
        if (!it.plan) return `<div class="border rounded p-2 mb-2">${head}</div>`;
        const cnt = st => it.plan.filter(x => x.st === st).length;
        const nAdd = it.plan.filter(x => x.action === 'add').length, nApply = it.plan.filter(x => x.action === 'apply' || x.action === 'merge' || x.action === 'overwrite').length;
        total.add += nAdd; total.apply += nApply;
        const chip = (n, label, cls) => n ? `<span class="px-1.5 py-0.5 rounded font-semibold ${cls}">${n} ${label}</span>` : '';
        const noMat = !it.hasMatricule ? '<div class="text-amber-800 font-semibold">⚠ Aucune colonne matricule trouvée dans ce fichier.</div>' : '';
        const details = it.plan.map((x, j) => ({x, j})).filter(o => o.x.st !== 'same' && o.x.st !== 'update');
        const optSel = (cur, arr) => arr.map(([v, l]) => `<option value="${v}"${v === cur ? ' selected' : ''}>${l}</option>`).join('');
        const list = bulkExisting(it.courseId);
        const detHtml = details.length ? `<details data-i="${i}" ${openSet.has(String(i)) ? 'open' : ''} class="mt-1"><summary class="cursor-pointer text-[11px] font-semibold text-blue-800">Voir les ${details.length} cas à examiner</summary><table class="w-full mt-1 text-[11px]"><tbody class="divide-y divide-slate-200">` + details.map(({x, j}) => {
          const tg = list.find(s => s.id === x.target);
          const what = {new: '<span class="text-emerald-700 font-bold">Nouveau</span>', probable: '<span class="text-amber-700 font-bold">Ressemble à</span>', conflict: '<span class="text-red-700 font-bold">Matricule différent de</span>'}[x.st];
          const opts = x.st === 'new' ? [['add', 'Ajouter'], ['skip', 'Ignorer']]
            : x.st === 'probable' ? [['merge', 'Compléter l\'existant'], ['add', 'Ajouter comme nouveau'], ['skip', 'Ignorer']]
            : [['skip', 'Ignorer'], ['overwrite', 'Remplacer le matricule'], ['add', 'Ajouter comme nouveau']];
          return `<tr><td class="py-0.5 pr-2">${escapeHtml(x.r.nom + ' ' + x.r.prenom)} <span class="text-slate-400 font-mono">${escapeHtml(x.r.matricule)}</span></td><td class="pr-2">${what}</td><td class="pr-2">${tg ? escapeHtml(tg.nom + ' ' + tg.prenom) + ' <span class="text-slate-400 font-mono">' + escapeHtml(tg.matricule || '') + '</span>' : ''}</td><td><select onchange="bulkSetAction(${i}, ${j}, this.value)" class="border border-slate-300 rounded px-1 py-0.5 bg-white">${optSel(x.action, opts)}</select></td></tr>`;
        }).join('') + '</tbody></table></details>' : '';
        return `<div class="border border-slate-300 rounded p-2 mb-2">${head}
          <div class="flex flex-wrap gap-1.5 text-[11px] mb-1">${chip(cnt('update'), 'matricule(s) à ajouter', 'bg-emerald-100 text-emerald-800')}${chip(cnt('same'), 'déjà à jour', 'bg-slate-100 text-slate-700')}${chip(cnt('new'), 'nouveau(x)', 'bg-sky-100 text-sky-800')}${chip(cnt('probable'), 'à vérifier', 'bg-amber-100 text-amber-800')}${chip(cnt('conflict'), 'matricule différent', 'bg-red-100 text-red-700')}</div>
          <div class="text-[11px] text-slate-500">${it.rows.length} ligne(s) dans le fichier · ${it.existing} étudiant(s) déjà dans l'UE · <strong>${it.absent}</strong> du registre absent(s) du fichier : <strong>conservé(s)</strong> (jamais supprimés)</div>${noMat}${detHtml}</div>`;
      }).join('');
      const btn = document.getElementById('bulkApplyBtn');
      btn.disabled = !bulkItems.some(it => it.plan);
      document.getElementById('bulkTotal').textContent = `${total.apply} étudiant(s) complétés (matricule), ${total.add} ajouté(s)`;
    }

    // Applique les opérations sur une liste d'étudiants (jamais de suppression) ; retourne {added, completed}
    function applyBulkOps(list, plan) {
      let added = 0, completed = 0;
      plan.forEach(x => {
        const act = x.action;
        if (act === 'none' || act === 'skip') return;
        const mk = String(x.r.matricule || '').trim();
        if (act === 'add') {
          if (list.some(s => sameStudent(s, x.r))) return;      // protection contre les doublons (ex. relance)
          list.push({id: `std_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`, matricule: mk, nom: x.r.nom, prenom: x.r.prenom});
          added++; return;
        }
        let tg = list.find(s => s.id === x.target) || list.find(s => sameStudent(s, x.r));
        if (!tg || !mk) return;
        if (act === 'overwrite') { if (tg.matricule !== mk) { tg.matricule = mk; completed++; } return; }
        if (!String(tg.matricule || '').trim()) { tg.matricule = mk; completed++; }   // apply | merge : seulement si vide
      });
      return {added, completed};
    }

    async function bulkApply() {
      if (bulkBusy) return;
      const items = bulkItems.filter(it => it.plan && it.courseId);
      if (!items.length) return;
      if (new Set(items.map(it => it.courseId)).size !== items.length && !confirm("Plusieurs fichiers vont vers la même UE. Continuer ?")) return;
      if (!confirm(`Appliquer l'import à ${items.length} UE ?\n\nAucun étudiant ne sera supprimé, présences et points restent intacts.\nUne sauvegarde (.json) de ces registres sera téléchargée avant les modifications.`)) return;
      bulkBusy = true;
      const report = [];
      try {
        // 1. sauvegarde de sécurité
        const backup = {date: new Date().toISOString(), registres: {}};
        items.forEach(it => {
          backup.registres[it.courseId] = it.courseId === currentCourseId ? JSON.parse(JSON.stringify(buildPayload())) : (bulkPayloads[it.courseId] || null);
        });
        try {
          const blob = new Blob([JSON.stringify(backup)], {type: 'application/json'});
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `sauvegarde_avant_import_${new Date().toISOString().slice(0, 10)}.json`;
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        } catch (e) { console.warn("Sauvegarde automatique impossible", e); }
        // 2. application
        for (const it of items) {
          const c = courses.find(x => x.id === it.courseId);
          let res;
          if (it.courseId === currentCourseId) {
            res = applyBulkOps(students, it.plan);
            sortStudents(); saveToStorage(); renderTable();
          } else {
            res = await bulkWriteRegistre(it.courseId, c, it.plan);
          }
          report.push(`• ${c ? c.codeUE : it.name} : ${res.added} ajouté(s), ${res.completed} matricule(s) complété(s)` + (res.error ? ` ⚠ ${res.error}` : ''));
        }
        ficheCache = {at: 0, payloads: null, online: false};
      } finally { bulkBusy = false; }
      alert("Import terminé :\n" + report.join('\n') + "\n\nLes étudiants déjà présents, leurs présences et leurs points n'ont pas été modifiés.");
      closeBulkModal();
    }

    // Écriture dans le registre d'une UE qui n'est pas ouverte : transaction Firestore (relit la version à jour, modifie
    // uniquement la liste des étudiants) + copie locale
    async function bulkWriteRegistre(courseId, course, plan) {
      const result = {added: 0, completed: 0, error: ''};
      const mutate = payload => {
        payload.students = Array.isArray(payload.students) ? payload.students : [];
        const r = applyBulkOps(payload.students, plan);
        result.added = r.added; result.completed = r.completed;
        payload.students.sort((a, b) => String(a.nom || '').localeCompare(String(b.nom || ''), 'fr', {sensitivity: 'base'}) || String(a.prenom || '').localeCompare(String(b.prenom || ''), 'fr', {sensitivity: 'base'}));
        payload.savedAt = new Date().toISOString();
        return payload;
      };
      const fresh = () => ({courseTitle: course ? `${course.titre} (${course.bloc})` : '', adminMetadata: Object.assign(blankAdminMetadata(), course ? {section: course.section, codeUE: course.codeUE, intituleUE: course.intituleUE, teacher: course.enseignant, periods: course.periodes} : {}),
        students: [], sessions: [], attendanceData: {}, abandonedStudents: {}, grades: {}, aaGrades: {}});
      let final = null;
      if (db) {
        const ref = yc(REMOTE_COLLECTION).doc(courseId);
        try {
          await db.runTransaction(async tx => {
            const snap = await tx.get(ref);
            let pl;
            if (snap.exists) { const x = snap.data(); pl = typeof x.data === 'string' ? JSON.parse(x.data) : x.data; } else pl = fresh();
            pl = mutate(pl);
            final = pl;
            tx.set(ref, {data: JSON.stringify(pl), savedAt: pl.savedAt, codeUE: (pl.adminMetadata && pl.adminMetadata.codeUE) || '', courseTitle: pl.courseTitle || ''});
          });
        } catch (err) { console.warn("Import groupé : écriture Firestore impossible", err); result.error = "écriture en ligne impossible (droits ou connexion), rien n'a été modifié"; return Object.assign(result, {added: 0, completed: 0}); }
      }
      try {
        const key = storageKeyFor(courseId);
        if (!db) {
          const raw = localStorage.getItem(key);
          final = mutate(raw ? JSON.parse(raw) : fresh());
        }
        if (final) storeOnlineCopy(courseId, final);
      } catch (e) { /* ignoré */ }
      return result;
    }
    function initBulkDrop() {
      const zone = document.getElementById('bulkDropZone');
      if (!zone) return;
      zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('bg-emerald-100'); });
      zone.addEventListener('dragleave', () => zone.classList.remove('bg-emerald-100'));
      zone.addEventListener('drop', e => { e.preventDefault(); zone.classList.remove('bg-emerald-100'); bulkAddFiles(e.dataTransfer.files); });
      document.getElementById('bulkFileInput').addEventListener('change', e => { bulkAddFiles(e.target.files); e.target.value = ''; });
    }
    initBulkDrop();

    // -------------------------------------------------------------
    // INSCRIPTION TARDIVE (T) : posée par l'admin dans un cours, elle s'applique aussi aux autres cours de l'étudiant
    //  - l'étudiant est retrouvé par son matricule, ou à défaut par son nom + prénom
    //  - toutes les séances des autres cours datées au plus tard de la séance marquée passent en T
    //  - seules les cases VIDES sont modifiées : un statut déjà encodé (P, A, R…) n'est jamais écrasé (il est signalé)
    // -------------------------------------------------------------
    async function propagateLateEnrollment(studentId, sessionId) {
      try {
        const std = students.find(s => s.id === studentId), sess = sessions.find(x => x.id === sessionId);
        if (!std || !sess || !currentCourseId) return;
        const ref = parseSessionDate(sess.date);
        if (!ref) return;
        const refTime = new Date(ref.year, ref.month - 1, ref.day).getTime();
        const payloads = await fetchAllPayloads(true);
        const plan = [];
        courses.forEach(c => {
          if (c.id === currentCourseId) return;
          const p = payloads[c.id];
          if (!p || !Array.isArray(p.students) || !Array.isArray(p.sessions)) return;
          const other = p.students.find(x => sameStudent(x, std));
          if (!other) return;
          const att = p.attendanceData || {};
          const todo = [], kept = [];
          p.sessions.forEach(sx => {
            const d = parseDateInPayload(p, sx.date);
            if (!d || new Date(d.year, d.month - 1, d.day).getTime() > refTime) return;
            const cur = (att[`${other.id}_${sx.id}`] || {}).status;
            if (!cur || cur === '?') todo.push(sx.id);
            else if (cur !== 'T') kept.push(`${sx.date} (${cur})`);
          });
          if (todo.length || kept.length) plan.push({c, other, todo, kept});
        });
        const work = plan.filter(x => x.todo.length);
        if (!work.length) {
          if (plan.length) alert(`Inscription tardive : ${std.nom} ${std.prenom} est aussi dans d'autres cours, mais aucune case vide à passer en T (cases déjà encodées conservées).`);
          return;
        }
        const lines = plan.map(x => `• ${x.c.codeUE} : ${x.todo.length} séance(s) → T` + (x.kept.length ? `  (déjà encodé, conservé : ${x.kept.slice(0, 4).join(', ')}${x.kept.length > 4 ? '…' : ''})` : ''));
        if (!confirm(`Inscription tardive de ${std.nom} ${std.prenom}.\n\nAppliquer aussi le T dans ses autres cours (séances jusqu'au ${sess.date}, cases vides seulement) ?\n\n${lines.join('\n')}`)) return;
        const out = [];
        for (const x of work) {
          const n = await writeLateEnrollment(x.c.id, x.other, x.todo);
          out.push(`• ${x.c.codeUE} : ${n.done} séance(s) passée(s) en T` + (n.error ? ` ⚠ ${n.error}` : ''));
        }
        ficheCache = {at: 0, payloads: null, online: false};
        alert("Inscription tardive appliquée :\n" + out.join('\n'));
      } catch (err) { console.warn("Propagation de l'inscription tardive impossible", err); }
    }
    // Écrit les T dans le registre d'un autre cours (transaction : relit la version à jour, ne touche qu'aux cases vides)
    async function writeLateEnrollment(courseId, other, sessIds) {
      const res = {done: 0, error: ''};
      const stamp = new Date().toISOString();
      const mutate = payload => {
        payload.attendanceData = payload.attendanceData || {};
        const st = (payload.students || []).find(x => x.id === other.id) || (payload.students || []).find(x => sameStudent(x, other));
        res.done = 0;
        if (!st) return null;
        sessIds.forEach(id => {
          if (!(payload.sessions || []).some(sx => sx.id === id)) return;
          const key = `${st.id}_${id}`, cur = (payload.attendanceData[key] || {}).status;
          if (cur && cur !== '?') return;            // jamais d'écrasement
          payload.attendanceData[key] = Object.assign({status: 'T', lateMin: 0, earlyMin: 0, quotite: 0, validatedAt: stamp}, whoStamp());
          res.done++;
        });
        payload.savedAt = stamp;
        return payload;
      };
      let final = null;
      if (db) {
        const refDoc = yc(REMOTE_COLLECTION).doc(courseId);
        try {
          await db.runTransaction(async tx => {
            const snap = await tx.get(refDoc);
            if (!snap.exists) return;
            const x = snap.data();
            const pl = mutate(typeof x.data === 'string' ? JSON.parse(x.data) : x.data);
            if (!pl || !res.done) return;
            final = pl;
            tx.set(refDoc, {data: JSON.stringify(pl), savedAt: pl.savedAt, codeUE: (pl.adminMetadata && pl.adminMetadata.codeUE) || x.codeUE || "", courseTitle: pl.courseTitle || x.courseTitle || ""});
          });
        } catch (err) { console.warn("Inscription tardive : écriture impossible", err); return {done: 0, error: "écriture en ligne impossible, rien n'a été modifié"}; }
      }
      try {
        const key = storageKeyFor(courseId);
        if (!db) { const raw = localStorage.getItem(key); final = raw ? mutate(JSON.parse(raw)) : null; }
        if (final) storeOnlineCopy(courseId, final);
      } catch (e) { /* ignoré */ }
      return res;
    }

