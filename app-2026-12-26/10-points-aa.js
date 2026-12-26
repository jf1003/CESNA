    // -------------------------------------------------------------
    // ENCODAGE DES POINTS PAR ACQUIS D'APPRENTISSAGE (AA) : un onglet par UE, 2 sessions
    // Le nombre d'AA se règle par cours dans « Gérer les cours » (champ « Nombre d'AA »).
    // Règles :
    //  - clic sur un AA : vert (acquis) -> non acquis (orange en 1re session, rouge en 2e) -> D (dispensé, compte comme acquis) -> vide
    //  - tous les AA verts : on peut encoder la note (50 à 100) -> « Réussite » (1re) / « Acquis » (2e)
    //  - un AA non acquis : « Ajourné » en 1re session, « Refus » en 2e session
    //  - ajourné en 1re session : les AA déjà acquis restent verts d'office en 2e session
    //  - réussi en 1re session : la 2e session est grisée
    //  - étudiant en abandon : tout en rouge, « Refus », dans les deux sessions
    // Données : aaGrades[studentId] = { a1: ['v','n','p','d',null,...]  (v acquis, n non acquis, p pas présenté = non acquis + info interne, d dispensé), n1: note, a2: [...], n2: note }
    // -------------------------------------------------------------
    const PASS_MARK = 50;               // note minimale (en %)
    const MAX_AA = 20;                  // nombre maximum d'AA par cours
    const ABANDON_LABEL = "Refus";      // libellé affiché pour un étudiant en abandon
    let gradeRows = [];                 // lignes affichées : { id, refresh, inputs }
    let gradeSaveTimer = null;
    let gradeNoticeTimer = null;

    // Nombre d'AA du cours affiché (0 = pas encore renseigné)
    function currentNbAA() {
      const c = courses.find(x => x.id === currentCourseId);
      const n = c ? parseInt(c.nbAA, 10) : NaN;
      return (n >= 1 && n <= MAX_AA) ? n : 0;
    }

    function validNote(x) {
      return (typeof x === 'number' && isFinite(x) && x >= PASS_MARK && x <= 100) ? x : null;
    }

    // Calcule l'état complet (cases, résultat, note) des deux sessions d'un étudiant
    function computeAA(stdId, n) {
      const g = aaGrades[stdId] || {};
      const get = (arr, i) => (arr && arr[i]) || null;

      if (abandonedStudents[stdId]) {
        const reds = Array(n).fill('x');
        return {
          s1: {state: 'abandon', cells: reds, fixed: null, result: 'refus', noteEnabled: false, note: null},
          s2: {state: 'abandon', cells: reds, fixed: null, result: 'refus', noteEnabled: false, note: null}
        };
      }

      // --- 1re session
      const c1 = Array.from({length: n}, (_, i) => get(g.a1, i));
      const anyN1 = c1.some(c => c === 'n' || c === 'p');   // « p » (pas présenté) compte comme non acquis
      const allV1 = c1.every(c => c === 'v' || c === 'd');      // acquis ou dispensé
      const note1 = validNote(g.n1);
      let r1 = 'pending';
      if (anyN1) r1 = 'ajourne';
      else if (allV1 && note1 !== null) r1 = 'reussite';
      const s1 = {state: 'open', cells: c1, fixed: null, result: r1, noteEnabled: allV1, note: allV1 ? note1 : null};

      // --- 2e session
      let s2;
      if (r1 === 'reussite') {
        s2 = {state: 'locked-success', cells: Array(n).fill(null), fixed: null, result: 'locked', noteEnabled: false, note: null};
      } else if (r1 !== 'ajourne') {
        s2 = {state: 'locked-pending', cells: Array(n).fill(null), fixed: null, result: 'locked', noteEnabled: false, note: null};
      } else {
        const fixed = c1.map(c => c === 'v' || c === 'd');                       // AA déjà acquis en 1re : d'office
        const c2 = c1.map((c, i) => (c === 'v' || c === 'd') ? c : get(g.a2, i));
        const anyN2 = c2.some(c => c === 'n' || c === 'p');
        const allV2 = c2.every(c => c === 'v' || c === 'd');
        const note2 = validNote(g.n2);
        let r2 = 'pending';
        if (anyN2) r2 = 'refus';
        else if (allV2 && note2 !== null) r2 = 'acquis';
        s2 = {state: 'open', cells: c2, fixed, result: r2, noteEnabled: allV2, note: allV2 ? note2 : null};
      }
      return {s1, s2};
    }

    function pruneAA(stdId) {
      const g = aaGrades[stdId];
      if (!g) return;
      ['a1', 'a2'].forEach(k => { if (g[k] && !g[k].some(Boolean)) delete g[k]; });
      if (g.n1 === undefined) delete g.n1;
      if (g.n2 === undefined) delete g.n2;
      if (!g.a1 && !g.a2 && g.n1 === undefined && g.n2 === undefined) delete aaGrades[stdId];
    }

    function setAA(stdId, k, i, val) {
      if (roBlock()) return;
      const g = aaGrades[stdId] || (aaGrades[stdId] = {});
      const arr = g['a' + k] || (g['a' + k] = []);
      for (let j = 0; j <= i; j++) if (arr[j] === undefined) arr[j] = null;
      arr[i] = val;
      pruneAA(stdId);
    }

    function setAANote(stdId, k, val) {
      const g = aaGrades[stdId] || (aaGrades[stdId] = {});
      if (val === null) delete g['n' + k]; else g['n' + k] = val;
      pruneAA(stdId);
    }

    function showGradeNotice(msg) {
      const el = document.getElementById('gradesNotice');
      if (!el) return;
      el.textContent = msg;
      el.classList.remove('hidden');
      clearTimeout(gradeNoticeTimer);
      gradeNoticeTimer = setTimeout(() => el.classList.add('hidden'), 6000);
    }

    function saveGrades() {
      indicateSaving();
      saveToStorage();
    }

    function flushGradeSave() {
      if (gradeSaveTimer) {
        clearTimeout(gradeSaveTimer);
        gradeSaveTimer = null;
        saveToStorage();
      }
    }

    function refreshGradeRow(stdId) {
      const row = gradeRows.find(r => r.id === stdId);
      if (row) row.refresh();
    }

    // Clic sur une case AA : vide -> acquis -> non acquis -> pas présenté (PP) -> vide (enseignant)
    // Admin : vide -> acquis -> non acquis -> PP -> dispensé -> vide
    function cycleAA(stdId, k, i) {
      if (roBlock() || gradeLocked()) return;
      const n = currentNbAA();
      if (!n) return;
      const st = computeAA(stdId, n);
      const ss = k === 1 ? st.s1 : st.s2;
      if (ss.state !== 'open' || (ss.fixed && ss.fixed[i])) return;
      const cur = ss.cells[i];

      const applyNextVal = (nextVal) => {
        setAA(stdId, k, i, nextVal);
        saveGrades();
        refreshGradeRow(stdId);
        updateGradeCounters();
      };

      if (cur === null) {
        applyNextVal('v');
      } else if (cur === 'v') {
        applyNextVal('n');
      } else if (cur === 'n') {
        applyNextVal('p');   // pas présenté (info interne : exporté comme NA)
      } else if (cur === 'p') {
        // Admin : p -> d (dispensé). Enseignant : le D lui est interdit, on revient simplement à vide.
        applyNextVal(isLoggedAdmin() ? 'd' : null);
      } else if (cur === 'd') {
        // La modification ou suppression d'un statut 'd' existant requiert également l'admin
        if (isLoggedAdmin()) {
          applyNextVal(null);
        } else {
          requireAdmin("Ce statut « D » a été validé par un administrateur : seul un administrateur peut le modifier.", () => {
            applyNextVal(null);
          });
        }
      }
    }

    // Clic sur une case AA : fenêtre de choix (même présentation que le pointage) ; D reste réservé aux administrateurs
    let aaPick = null;   // { stdId, k, i }
    function openAAPicker(stdId, k, i) {
      if (roBlock() || gradeLocked()) return;
      const n = currentNbAA();
      if (!n) return;
      const ss = k === 1 ? computeAA(stdId, n).s1 : computeAA(stdId, n).s2;
      if (ss.state !== 'open' || (ss.fixed && ss.fixed[i])) return;
      const cur = ss.cells[i];
      const std = students.find(s => s.id === stdId);
      aaPick = {stdId, k, i};
      document.getElementById('aaPickTitle').textContent = `AA ${i + 1} — ${k === 1 ? '1ʳᵉ' : '2ᵉ'} session`;
      document.getElementById('aaPickName').textContent = std ? `${std.nom} ${std.prenom || ''}`.trim() : '';
      const tile = (val, txt, cls, title, locked) =>
        `<button onclick="applyAAChoice(${val === null ? 'null' : `'${val}'`})" title="${title}"
          class="relative h-20 ${cls} hover:brightness-105 active:scale-95 border-2 border-slate-600 rounded flex items-center justify-center text-3xl font-black transition shadow${cur === val ? ' ring-4 ring-blue-600' : ''}">
          ${locked ? '<span class="absolute top-1 right-1.5 text-[11px] leading-none">🔒</span>' : ''}${txt}</button>`;
      document.getElementById('aaPickGrid').innerHTML =
        tile('v', '✓', AA_GREEN, 'Acquis') +
        tile('n', '✕', k === 1 ? AA_ORANGE : AA_RED, 'Non acquis') +
        tile('p', 'PP', AA_PP, 'Pas présenté (info interne : compté comme non acquis, exporté « NA »)') +
        tile('d', 'D', AA_DISP, 'Dispensé (validation administrateur)', !isLoggedAdmin()) +
        tile(null, '?', 'bg-[#cbd5e1] text-slate-600', 'Effacer (non encodé)');
      document.getElementById('aaPickModal').classList.remove('hidden');
    }
    function closeAAPicker() {
      document.getElementById('aaPickModal').classList.add('hidden');
      aaPick = null;
    }
    function applyAAChoice(val) {
      if (!aaPick) return;
      const {stdId, k, i} = aaPick;
      if (roBlock() || gradeLocked()) { closeAAPicker(); return; }
      const n = currentNbAA();
      const ss = k === 1 ? computeAA(stdId, n).s1 : computeAA(stdId, n).s2;
      const cur = ss.cells[i];
      const doIt = () => {
        closeAAPicker();
        if (val === cur) return;
        setAA(stdId, k, i, val);
        saveGrades();
        refreshGradeRow(stdId);
        updateGradeCounters();
      };
      if ((val === 'd' || cur === 'd') && val !== cur && !isLoggedAdmin()) {
        closeAAPicker();
        requireAdmin(val === 'd' ? "Le statut « D » (dispensé) ne peut être posé que par un administrateur."
          : "Ce statut « D » a été validé par un administrateur : seul un administrateur peut le modifier.", doIt);
        return;
      }
      doIt();
    }

    // Clic sur « AA n » dans l'en-tête : marque l'AA acquis pour toutes les cases encore vides
    function fillAAColumn(k, i) {
      if (roBlock() || gradeLocked()) return;
      const n = currentNbAA();
      if (!n) return;
      const targets = students.filter(s => {
        const ss = k === 1 ? computeAA(s.id, n).s1 : computeAA(s.id, n).s2;
        return ss.state === 'open' && !(ss.fixed && ss.fixed[i]) && ss.cells[i] === null;
      });
      if (targets.length === 0) { showGradeNotice(`AA ${i + 1} : aucune case vide à remplir.`); return; }
      if (!confirm(`Marquer l'AA ${i + 1} comme acquis pour ${targets.length} étudiant(s) (${k === 1 ? '1ère' : '2ème'} session, cases vides uniquement) ?`)) return;
      targets.forEach(s => setAA(s.id, k, i, 'v'));
      saveGrades();
      targets.forEach(s => refreshGradeRow(s.id));
      updateGradeCounters();
    }

    // Valide et enregistre la note saisie (50 à 100). Retourne false si elle est refusée.
    function commitAANote(stdId, k, input) {
      if (roBlock()) return;
      if (gradeLocked()) { refreshGradeRow(stdId); return false; }
      const n = currentNbAA();
      const st = computeAA(stdId, n);
      const ss = k === 1 ? st.s1 : st.s2;
      if (ss.state !== 'open' || !ss.noteEnabled) { refreshGradeRow(stdId); return false; }

      const g = aaGrades[stdId] || {};
      const cur = g['n' + k] === undefined ? null : g['n' + k];
      const raw = String(input.value).trim().replace(',', '.');
      let next;

      if (raw === '') {
        next = null;
      } else {
        const v = Number(raw);
        if (!isFinite(v)) {
          showGradeNotice("Valeur invalide : encodez une note entre 50 et 100.");
          refreshGradeRow(stdId);
          return false;
        }
        if (v < PASS_MARK) {
          showGradeNotice(`Pas de note en dessous de ${PASS_MARK} : marquez un AA « non acquis » pour ajourner l'étudiant.`);
          refreshGradeRow(stdId);
          return false;
        }
        if (v > 100) {
          showGradeNotice("Le maximum est 100.");
          refreshGradeRow(stdId);
          return false;
        }
        next = Math.round(v * 10) / 10;
      }

      if (next === cur) { refreshGradeRow(stdId); return true; }
      setAANote(stdId, k, next);
      saveGrades();
      refreshGradeRow(stdId);
      updateGradeCounters();
      return true;
    }

    // Place le curseur sur la note suivante (ou précédente) encodable dans la même colonne
    function focusNextNote(stdId, k, dir) {
      let i = gradeRows.findIndex(r => r.id === stdId);
      if (i < 0) return;
      for (i += dir; i >= 0 && i < gradeRows.length; i += dir) {
        const inp = gradeRows[i].inputs[k];
        if (inp && !inp.disabled) { inp.focus(); return; }
      }
    }

    // Couleurs (comme sur le modèle) : vert foncé = acquis, jaune-orangé = non acquis (1re), rouge = non acquis (2e) / refus
    const AA_GREEN = "bg-[#3f8a24] text-white";
    const AA_DISP = "bg-[#bae6fd] text-[#075985]";   // D = dispensé (même couleur que dans les pointages)
    const AA_ORANGE = "bg-[#ffc000] text-[#5c3d00]";
    const AA_PP = "bg-orange-500 hover:bg-orange-600 text-white";   // PP = pas présenté (info interne)
    const AA_RED = "bg-[#ff0000] text-white";
    const AA_GREY = "bg-[#d9d9d9]";

    function buildAARow(std, index, n) {
      const tr = document.createElement('tr');
      tr.className = (index % 2 === 0 ? "bg-amber-50/30" : "bg-white") + " hover:bg-yellow-50";
      const mk = (cls) => { const td = document.createElement('td'); td.className = cls; tr.appendChild(td); return td; };

      mk("py-2 px-1 text-center font-medium border border-slate-300 text-slate-700").innerText = index + 1;

      const tdName = mk("py-1.5 px-3 border border-slate-300 leading-tight");
      tdName.innerHTML = `
        <div class="font-bold uppercase text-slate-900 truncate${studentNameClass()}" ${studentNameAttrs(std)}>${escapeHtml(std.nom)}</div>
        <div class="capitalize text-slate-600 truncate">${escapeHtml(std.prenom)}</div>`;

      const tdRate = mk("py-2 px-1 text-center font-bold border border-slate-300");
      const tdAb = mk("py-2 px-1 text-center font-bold border border-slate-300 cursor-pointer select-none");
      tdAb.title = "Cliquer pour changer l'abandon";
      tdAb.onclick = () => toggleAbandon(std.id);

      const S = {};
      const inputs = {};
      [1, 2].forEach(k => {
        const sess = S[k] = {btns: [], tds: []};
        for (let i = 0; i < n; i++) {
          const td = mk("");
          const b = document.createElement('button');
          b.type = 'button';
          b.className = "block w-full h-8 font-black text-sm leading-none";
          b.onclick = () => openAAPicker(std.id, k, i);
          td.appendChild(b);
          sess.btns.push(b);
          sess.tds.push(td);
        }
        sess.tdNote = mk("");
        const input = document.createElement('input');
        input.type = 'text';
        input.inputMode = 'decimal';
        input.maxLength = 5;
        input.autocomplete = 'off';
        input.setAttribute('aria-label', `Note ${k === 1 ? '1re' : '2e'} session`);
        input.className = "w-full h-8 text-center font-bold bg-transparent outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-blue-500 disabled:cursor-not-allowed";
        input.onfocus = () => input.select();
        input.onchange = () => commitAANote(std.id, k, input);
        input.onkeydown = (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (commitAANote(std.id, k, input)) focusNextNote(std.id, k, 1);
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            focusNextNote(std.id, k, e.key === 'ArrowUp' ? -1 : 1);
          }
        };
        sess.tdNote.appendChild(input);
        sess.input = input;
        inputs[k] = input;
        sess.tdDel = mk("");
      });

      function paint(k, ss) {
        const sess = S[k];
        const locked = ss.state === 'locked-success' || ss.state === 'locked-pending';
        const abandon = ss.state === 'abandon';
        const sep = (k === 2) ? " border-l-[6px] border-l-black" : "";

        for (let i = 0; i < n; i++) {
          const v = ss.cells[i];
          const b = sess.btns[i];
          let cls = "p-0 border border-white ", txt = '', title = '', dis = false;
          if (locked) {
            cls += AA_GREY; dis = true;
            title = ss.state === 'locked-success'
              ? "Réussi en 1ʳᵉ session : 2ᵉ session non applicable"
              : "S'ouvre seulement après un ajournement en 1ʳᵉ session";
          } else if (abandon) {
            cls += AA_RED; txt = '✕'; dis = true; title = "Abandon";
          } else if (v === 'd') {
            const auto = !!(ss.fixed && ss.fixed[i]);
            cls += AA_DISP + (auto ? " opacity-80" : ""); txt = 'D'; dis = auto;
            title = auto ? "Dispensé en 1ʳᵉ session : dispensé d'office" : "Dispensé (cliquer pour changer)";
          } else if (v === 'v') {
            const auto = !!(ss.fixed && ss.fixed[i]);
            cls += AA_GREEN + (auto ? " opacity-80" : ""); txt = '✓'; dis = auto;
            title = auto ? "Acquis en 1ʳᵉ session : acquis d'office" : "Acquis (cliquer pour changer)";
          } else if (v === 'n') {
            cls += (k === 1 ? AA_ORANGE : AA_RED); txt = '✕';
            title = "Non acquis (cliquer pour changer)";
          } else if (v === 'p') {
            cls += AA_PP; txt = 'PP';
            title = "Pas présenté (info interne : compté comme non acquis et exporté « NA ») — cliquer pour changer";
          } else {
            cls += "bg-white hover:bg-slate-100 text-slate-300";
            title = "Cliquer : acquis";
          }
          if (i === 0) cls += sep;
          sess.tds[i].className = cls;
          sess.tds[i].title = title;
          b.textContent = txt;
          b.disabled = dis;
          b.className = "block w-full h-8 font-black text-sm leading-none " + (dis ? "cursor-not-allowed" : "cursor-pointer");
        }

        // Note
        const noteOn = ss.state === 'open' && ss.noteEnabled;
        sess.input.disabled = !noteOn;
        sess.input.value = noteOn && ss.note !== null ? String(ss.note) : '';
        sess.tdNote.className = "p-0 border border-slate-300 " +
          (locked ? AA_GREY : noteOn ? "bg-white" : "bg-slate-100");
        sess.tdNote.title = locked ? "" : noteOn ? "Note de 50 à 100"
          : (abandon ? "Abandon" : "Tous les AA doivent être acquis (verts) pour encoder la note");
        if (n === 0) sess.tdNote.className += sep;

        // Délibération
        const labels = k === 1
          ? {reussite: 'Réussite', ajourne: 'Ajourné', refus: ABANDON_LABEL === 'Refus' && abandon ? ABANDON_LABEL : 'Refus', pending: ''}
          : {acquis: 'Acquis', refus: 'Refus', pending: '', locked: ''};
        const res = ss.result;
        const color = (res === 'reussite' || res === 'acquis') ? "text-emerald-700"
          : res === 'ajourne' ? "text-amber-700" : res === 'refus' ? "text-red-700" : "";
        sess.tdDel.textContent = locked ? '' : (labels[res] || '');
        sess.tdDel.className = "px-1 py-1 border border-slate-300 text-center font-bold align-middle " +
          (locked ? AA_GREY : color);
      }

      function refresh() {
        const st = computeAA(std.id, n);
        const rate = calculateStudentRate(std.id);
        tdRate.innerText = fmtRate(rate);
        tdRate.className = "py-2 px-1 text-center font-bold border border-slate-300 " +
          (rate === null ? 'text-slate-400' : rate >= 80 ? 'text-emerald-700' : rate >= 50 ? 'text-amber-700' : 'text-rose-700');
        tdAb.innerHTML = abandonedStudents[std.id]
          ? `<span class="text-red-700 bg-red-100 px-1.5 py-0.5 rounded border border-red-300">OUI</span>`
          : `<span class="text-emerald-800">NON</span>`;
        paint(1, st.s1);
        paint(2, st.s2);
      }

      return {id: std.id, tr, inputs, refresh};
    }

    function updateGradeCounters() {
      const n = currentNbAA();
      const c = {success: 0, second: 0, refus: 0, pending: 0};
      if (n) {
        students.forEach(std => {
          const st = computeAA(std.id, n);
          if (st.s1.state === 'abandon') c.refus++;
          else if (st.s1.result === 'reussite' || st.s2.result === 'acquis') c.success++;
          else if (st.s2.result === 'refus') c.refus++;
          else if (st.s1.result === 'ajourne') c.second++;
          else c.pending++;
        });
      }
      const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
      set('cntSuccess', c.success);
      set('cntSecond', c.second);
      set('cntRefus', c.refus);
      set('cntNone', c.pending);
    }

    function renderGradesTable() {
      const tbody = document.getElementById('gradesTableBody');
      const thead = document.getElementById('gradesHead');
      const cols = document.getElementById('gradesCols');
      const table = document.getElementById('gradesTable');
      if (!tbody) return;
      renderCdeBar();
      tbody.innerHTML = '';
      thead.innerHTML = '';
      cols.innerHTML = '';
      gradeRows = [];

      const n = currentNbAA();
      document.getElementById('gradesCourseName').textContent = currentCourseId && courseTitle ? `— ${courseTitle}` : '';
      const info = document.getElementById('gradesAAInfo');
      info.textContent = n ? `${n} AA` : '';
      info.classList.toggle('hidden', !n);
      const labels = currentAALabels().slice(0, n);
      const det = document.getElementById('gradesAAList');
      det.classList.toggle('hidden', !labels.length);
      document.getElementById('gradesAAListCount').textContent = labels.length ? `(${labels.length})` : '';
      document.getElementById('gradesAAListItems').innerHTML = labels.map((l, i) =>
        `<li><span class="inline-block w-12 font-bold text-[#0a3a60]">AA ${i + 1}</span>${escapeHtml(l)}</li>`).join('');
      table.style.width = '';

      const message = (title, text, btn) => {
        if (!isLoggedAdmin() && !n && currentCourseId) {
          title = "Les acquis d'apprentissage de ce cours ne sont pas encore encodés";
          text = "Contactez un administrateur : il doit les renseigner avant que vous puissiez encoder les points.";
          btn = '';
        }
        tbody.innerHTML = `
          <tr><td class="py-14 px-6 text-center bg-white border border-slate-300">
            <p class="font-bold text-[#0a3a60] text-lg mb-1">${title}</p>
            <p class="text-xs text-slate-500 mb-3">${text}</p>${btn || ''}
          </td></tr>`;
        updateGradeCounters();
      };

      if (!currentCourseId) {
        message("Choisissez votre UE dans le menu déroulant", "Les points s'encodent par UE, pour les étudiants de ce cours.");
        return;
      }
      if (!n) {
        message("Le nombre d'AA de ce cours n'est pas encore renseigné",
          "Déposez le dossier pédagogique de l'UE (PDF) dans le cadre ci-dessus : les AA sont lus automatiquement. Vous pouvez aussi indiquer leur nombre dans « Gérer les cours ».",
          `<button onclick="openCoursesModal(); editCourse(currentCourseId);" class="px-3 py-1.5 bg-[#0a3a60] hover:bg-blue-900 text-white text-xs font-bold rounded shadow transition">⚙ Renseigner le nombre d'AA</button>`);
        return;
      }
      if (students.length === 0) {
        message("Aucun étudiant dans ce cours", "Ajoutez ou importez vos étudiants (boutons en haut), puis revenez encoder les points.");
        return;
      }

      // Largeurs de colonnes + en-têtes (dépendent du nombre d'AA)
      const widths = isMobileView() ? [28, 120, 44, 52] : [40, 220, 64, 80];
      for (let k = 0; k < 2; k++) { for (let i = 0; i < n; i++) widths.push(46); widths.push(70, 110); }
      widths.push(isMobileView() ? 150 : 240);   // Remarques
      cols.innerHTML = widths.map(w => `<col style="width:${w}px">`).join('');
      table.style.width = widths.reduce((a, b) => a + b, 0) + 'px';

      const th = "py-1.5 px-1 text-center font-bold border border-slate-400";
      let r1 = `<tr class="header-primary text-white">
        <th rowspan="2" class="${th}">N°</th>
        <th rowspan="2" class="${th} !text-left px-3">Nom &amp; Prénom</th>
        <th rowspan="2" class="${th}">Prés.</th>
        <th rowspan="2" class="${th}">Abandon</th>
        <th colspan="${n + 2}" class="${th}">1<sup>ère</sup> session</th>
        <th colspan="${n + 2}" class="${th} border-l-[6px] border-l-black">2<sup>ème</sup> session</th>
        <th rowspan="2" class="${th} !text-left px-3">Remarques</th></tr>`;
      let r2 = `<tr class="header-secondary text-white">`;
      for (let k = 1; k <= 2; k++) {
        for (let i = 0; i < n; i++) {
          r2 += `<th class="${th} text-[11px] cursor-pointer hover:bg-blue-900 transition${k === 2 && i === 0 ? ' border-l-[6px] border-l-black' : ''}"
            title="${escapeHtml(((currentAALabels()[i] ? 'AA ' + (i + 1) + ' : ' + currentAALabels()[i] + ' — ' : '')) + 'Clic : AA ' + (i + 1) + ' acquis pour tous les étudiants (cases vides)')}" onclick="fillAAColumn(${k}, ${i})">AA ${i + 1}</th>`;
        }
        r2 += `<th class="${th}">Note</th><th class="${th}">Délibération</th>`;
      }
      r2 += `</tr>`;
      thead.innerHTML = r1 + r2;

      students.forEach((std, i) => {
        const row = buildAARow(std, i, n);
        row.tr.appendChild(buildNoteCell(std));
        tbody.appendChild(row.tr);
        gradeRows.push(row);
        row.refresh();
      });
      updateGradeCounters();
    }

