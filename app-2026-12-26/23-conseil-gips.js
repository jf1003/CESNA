    // -------------------------------------------------------------
    // VALIDATION PAR LE CONSEIL DES ÉTUDES + EXPORT EXCEL DES POINTS (modèle « EBUS » du conseil)
    //  - réservé aux admins ; l'encodage de l'UE est verrouillé tant que la validation n'est pas annulée
    //  - le fichier est fabriqué à partir du modèle Excel (formules, feuilles masquées, mises en forme conservées) :
    //    seules les données sont écrites (feuille cachée DONNEES + saisies de la feuille EBUS)
    //  - nom du fichier = code UE (ex. 353-1-A.xlsx) ; notes sur 100, périodes de l'UE lues par les formules du modèle
    // -------------------------------------------------------------
    let cdeValidation = null;            // { at, byName, byEmail } : enregistré avec le registre de l'UE
    const CDE_MAX_ROWS = 68;             // lignes d'étudiants prévues par le modèle (13 à 80)
    const CDE_MAX_AA = 6;                // colonnes AA1 à AA6 du modèle

    // Colonne « Remarques » : une note interne par étudiant (jamais reprise dans l'export Excel du conseil)
    let studentNotes = {};   // { studentId: "texte" }

    // Date de la 2ᵉ session (AAAA-MM-JJ) : saisie par l'enseignant, reprise dans l'Excel du conseil
    let session2Date = '';
    function fmtDateFr(iso) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
      return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
    }
    function hasSession2() {
      try { return students.some(s => computeAA(s.id, currentNbAA()).s2.state === 'open'); } catch (e) { return false; }
    }
    function onSession2Date(el) {
      if (YEAR_RO || cdeValidation) { el.value = session2Date; return; }
      session2Date = /^\d{4}-\d{2}-\d{2}$/.test(el.value) ? el.value : '';
      indicateSaving();
      clearTimeout(gradeSaveTimer);
      gradeSaveTimer = setTimeout(() => { gradeSaveTimer = null; saveGrades(); }, 800);
    }
    function renderS2DateBar() {
      const bar = document.getElementById('s2DateBar');
      if (!bar) return;
      if (!session2Date && !hasSession2()) { bar.className = 'hidden'; bar.innerHTML = ''; return; }
      const ro = !!(YEAR_RO || cdeValidation);
      bar.className = 'shrink-0 mb-2 flex flex-wrap items-center gap-2 border border-amber-300 bg-amber-50 text-amber-900 rounded px-3 py-2 text-xs';
      bar.innerHTML = `<span class="font-bold">📅 Date de la 2ᵉ session</span>
        <input type="date" value="${escapeHtml(session2Date)}" ${ro ? 'disabled' : ''} onchange="onSession2Date(this)" class="border border-amber-400 rounded px-2 py-1 bg-white text-slate-900">
        <span class="text-amber-800">Reprise dans le fichier Excel du conseil (« Affichage des points »).</span>`;
    }
    function onStudentNote(stdId, el) {
      if (YEAR_RO) { el.value = studentNotes[stdId] || ''; return; }
      const v = el.value;
      if (v.trim()) studentNotes[stdId] = v; else delete studentNotes[stdId];
      indicateSaving();
      clearTimeout(gradeSaveTimer);
      gradeSaveTimer = setTimeout(() => { gradeSaveTimer = null; saveGrades(); }, 800);
    }
    function buildNoteCell(std) {
      const td = document.createElement('td');
      td.className = 'border border-slate-300 p-0 bg-white';
      const inp = document.createElement('input');
      inp.type = 'text'; inp.maxLength = 500; inp.value = studentNotes[std.id] || '';
      inp.placeholder = 'Remarque…'; inp.readOnly = !!YEAR_RO;
      inp.title = "Note interne : n'apparaît pas dans l'export";
      inp.className = 'w-full h-full px-2 py-2.5 text-xs text-slate-800 bg-transparent outline-none focus:bg-yellow-50';
      inp.addEventListener('input', () => onStudentNote(std.id, inp));
      td.appendChild(inp);
      return td;
    }

    function gradeLocked() {
      if (!cdeValidation) return false;
      showGradeNotice("Points validés par le conseil des études : encodage verrouillé. Un administrateur peut annuler la validation.");
      return true;
    }

    function cdeFileName(ctx) {
      return (ctx.codeUE || 'points').replace(/[\\/:*?"<>|]+/g, '-').trim() + '.xlsx';
    }

    function renderCdeBar() {
      renderS2DateBar();
      const bar = document.getElementById('cdeBar');
      if (!bar) return;
      const admin = isLoggedAdmin();
      if (cdeValidation) {
        const d = new Date(cdeValidation.at);
        const when = isNaN(d) ? '' : d.toLocaleDateString('fr-BE') + ' à ' + d.toLocaleTimeString('fr-BE', {hour: '2-digit', minute: '2-digit'});
        bar.className = 'shrink-0 mb-2 flex flex-wrap items-center gap-2 border border-emerald-400 bg-emerald-50 text-emerald-900 rounded px-3 py-2 text-xs';
        bar.innerHTML = `<span class="font-bold">✅ Points validés par le conseil des études</span>
          <span>${when ? 'le ' + escapeHtml(when) : ''}${cdeValidation.byName ? ' par ' + escapeHtml(cdeValidation.byName) : ''} — encodage verrouillé.</span>
          ${admin ? `<button onclick="downloadCdeExcel()" class="ml-auto px-2.5 py-1 bg-emerald-700 hover:bg-emerald-800 text-white rounded font-semibold">⬇ Affichage des points</button>
          <button onclick="exportGips()" class="px-2.5 py-1 bg-[#0a3a60] hover:bg-[#082d4a] text-white rounded font-semibold" title="Fichier d'import pour le programme de gestion des étudiants">📤 Export GIPS</button>
          <button onclick="cancelCdeValidation()" class="px-2.5 py-1 bg-white border border-slate-400 hover:bg-slate-100 text-slate-800 rounded font-semibold">↩ Annuler la validation</button>` : ''}`;
      } else if (admin) {
        bar.className = 'shrink-0 mb-2 flex flex-wrap items-center gap-2 border border-slate-300 bg-white rounded px-3 py-2 text-xs';
        bar.innerHTML = `<button onclick="validateByCouncil()" class="px-3 py-1.5 bg-[#0a3a60] hover:bg-[#082d4a] text-white rounded font-bold">🏛️ Valider par le conseil des études</button>
          <span class="text-slate-600">Crée le fichier Excel du conseil et verrouille l'encodage de cette UE (annulable par un admin).</span>`;
      } else {
        bar.className = 'hidden';
        bar.innerHTML = '';
      }
    }

    // Prépare les données de l'UE courante ; renvoie { error } si le fichier ne peut pas être fait
    function cdeContext() {
      const c = currentCourse() || {};
      const m = adminMetadata || {};
      const codeUE = String(m.codeUE || c.codeUE || '').trim();
      const titre = String(m.intituleUE || c.intituleUE || c.titre || courseTitle || '').trim();
      const periods = parseInt(String(m.periods || c.periodes || ''), 10) || 0;
      const n = currentNbAA();
      if (!codeUE) return {error: "Le code UE (ex. 353-1-A) est introuvable pour cette UE."};
      if (!n) return {error: "Les acquis d'apprentissage (AA) de l'UE ne sont pas encore renseignés."};
      if (n > CDE_MAX_AA) return {error: `Le modèle du conseil prévoit au maximum ${CDE_MAX_AA} AA ; cette UE en a ${n}.`};
      if (!periods) return {error: "Le nombre de périodes de l'UE est introuvable (ex. 70p)."};
      if (!students.length) return {error: "Aucun étudiant dans cette UE."};
      if (students.length > CDE_MAX_ROWS) return {error: `Le modèle du conseil prévoit au maximum ${CDE_MAX_ROWS} étudiants ; cette UE en a ${students.length}.`};
      const rows = students.slice().sort((a, b) => String(a.nom || '').localeCompare(String(b.nom || ''), 'fr', {sensitivity: 'base'}) ||
        String(a.prenom || '').localeCompare(String(b.prenom || ''), 'fr', {sensitivity: 'base'}));
      const map = {v: 'A', n: 'NA', p: 'NA', d: 'D'};   // PP (pas présenté) = info interne : exporté comme NA
      const incomplete = [], noMat = [];
      const out = rows.map(s => {
        const name = `${s.nom || ''} ${s.prenom || ''}`.replace(/\s+/g, ' ').trim();
        const mat = String(s.matricule || '').trim();
        if (!mat) noMat.push(name);
        const r = {name, mat, s1: Array(n).fill(''), n1: null, s2: Array(n).fill(''), n2: null};
        const st = computeAA(s.id, n);
        if (st.s1.state === 'abandon') { r.s1 = Array(n).fill('PP'); return r; }
        r.s1 = st.s1.cells.map(x => map[x] || '');
        if (st.s1.noteEnabled && st.s1.note !== null) r.n1 = st.s1.note;
        if (st.s1.result === 'pending') incomplete.push(name);
        if (st.s2.state === 'open') {
          r.s2 = st.s2.cells.map(x => map[x] || '');
          if (st.s2.noteEnabled && st.s2.note !== null) r.n2 = st.s2.note;
          if (st.s2.result === 'pending') incomplete.push(name);
        }
        return r;
      });
      return {codeUE, titre, periods, n, teacher: String(m.teacher || c.enseignant || '').trim(), year: String(m.academicYear || YEAR || '').trim(), s2Date: fmtDateFr(session2Date), rows: out, incomplete, noMat};
    }

    // --- petit outillage XML (feuilles du modèle)
    function xlColNum(L) { let n = 0; for (const ch of L) n = n * 26 + ch.charCodeAt(0) - 64; return n; }
    function xlSheet(xml) {
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      if (doc.getElementsByTagName('parsererror').length) throw new Error("Modèle Excel illisible");
      const NS = doc.documentElement.namespaceURI;
      const sd = doc.getElementsByTagNameNS(NS, 'sheetData')[0];
      const rows = new Map();
      for (const r of Array.from(sd.children)) rows.set(parseInt(r.getAttribute('r'), 10), r);
      const getRow = n => {
        let row = rows.get(n);
        if (row) return row;
        row = doc.createElementNS(NS, 'row'); row.setAttribute('r', String(n));
        const next = Array.from(sd.children).find(x => parseInt(x.getAttribute('r'), 10) > n);
        sd.insertBefore(row, next || null); rows.set(n, row);
        return row;
      };
      return {
        doc, NS,
        set(ref, val) {   // saisie : texte, nombre ou vide
          const m = ref.match(/^([A-Z]+)(\d+)$/), rowN = parseInt(m[2], 10), colN = xlColNum(m[1]);
          const row = getRow(rowN);
          let cell = Array.from(row.children).find(x => x.getAttribute('r') === ref);
          if (!cell) {
            cell = doc.createElementNS(NS, 'c'); cell.setAttribute('r', ref);
            const next = Array.from(row.children).find(x => xlColNum(x.getAttribute('r').match(/^[A-Z]+/)[0]) > colN);
            row.insertBefore(cell, next || null);
          }
          if (cell.getElementsByTagNameNS(NS, 'f').length) return;   // on n'écrase jamais une formule
          while (cell.firstChild) cell.removeChild(cell.firstChild);
          cell.removeAttribute('t');
          if (val === '' || val === null || val === undefined) return;
          if (typeof val === 'number') {
            const v = doc.createElementNS(NS, 'v'); v.textContent = String(val); cell.appendChild(v);
          } else {
            cell.setAttribute('t', 'inlineStr');
            const is = doc.createElementNS(NS, 'is'), t = doc.createElementNS(NS, 't');
            t.setAttribute('xml:space', 'preserve'); t.textContent = String(val); is.appendChild(t); cell.appendChild(is);
          }
        },
        setCache(ref, val) {   // valeur en cache d'une cellule à formule (texte ou nombre) ; la formule est conservée
          const m = ref.match(/^([A-Z]+)(\d+)$/), row = getRow(parseInt(m[2], 10));
          const cell = Array.from(row.children).find(x => x.getAttribute('r') === ref);
          if (!cell || !cell.getElementsByTagNameNS(NS, 'f').length) return;
          for (const ch of Array.from(cell.children)) if (ch.localName === 'v') cell.removeChild(ch);
          cell.removeAttribute('t');
          if (val === '' || val === null || val === undefined) { cell.setAttribute('t', 'str'); }
          else if (typeof val === 'number') { /* numérique : pas de type */ }
          else cell.setAttribute('t', 'str');
          const v = doc.createElementNS(NS, 'v'); v.textContent = (val === null || val === undefined) ? '' : String(val); cell.appendChild(v);
        },
        aaCols(first, n) {   // n colonnes d'AA visibles à partir de la colonne « first » (4 visibles par défaut dans le modèle)
          const colsEl = doc.getElementsByTagNameNS(NS, 'cols')[0];
          if (!colsEl) return;
          const setHidden = (idx, hide) => {
            const c = Array.from(colsEl.children).find(x => +x.getAttribute('min') <= idx && idx <= +x.getAttribute('max'));
            if (!c || (c.hasAttribute('hidden') === hide)) return;
            const mn = +c.getAttribute('min'), mx = +c.getAttribute('max');
            const mk = (a, b) => { const e = c.cloneNode(false); e.setAttribute('min', a); e.setAttribute('max', b); return e; };
            const one = mk(idx, idx);
            if (hide) one.setAttribute('hidden', '1'); else one.removeAttribute('hidden');
            const parts = [];
            if (mn < idx) parts.push(mk(mn, idx - 1));
            parts.push(one);
            if (mx > idx) parts.push(mk(idx + 1, mx));
            for (const e of parts) colsEl.insertBefore(e, c);
            colsEl.removeChild(c);
          };
          for (let k = 0; k < 6; k++) { if (k < 4 && k >= n) setHidden(first + k, true); if (k >= 4 && k < n) setHidden(first + k, false); }
        },
        getStyle(ref) {
          const row = rows.get(parseInt(ref.match(/\d+$/)[0], 10));
          const cell = row && Array.from(row.children).find(x => x.getAttribute('r') === ref);
          return cell ? cell.getAttribute('s') : null;
        },
        setStyle(ref, s) {
          const row = rows.get(parseInt(ref.match(/\d+$/)[0], 10));
          const cell = row && Array.from(row.children).find(x => x.getAttribute('r') === ref);
          if (cell) cell.setAttribute('s', String(s));
        },
        unhideCols(min) {
          for (const c of Array.from(doc.getElementsByTagNameNS(NS, 'col'))) if (c.getAttribute('min') === String(min)) c.removeAttribute('hidden');
        },
        xml() { for (const r of Array.from(sd.children)) r.removeAttribute('spans'); return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + new XMLSerializer().serializeToString(doc.documentElement); }
      };
    }

    async function buildCdeWorkbook(ctx) {
      if (typeof JSZip === 'undefined') throw new Error("La bibliothèque JSZip n'est pas chargée (connexion Internet nécessaire).");
      const zip = await JSZip.loadAsync(CDE_TEMPLATE_B64, {base64: true});
      const aaCols1 = ['D', 'E', 'F', 'G', 'H', 'I'], aaCols2 = ['R', 'S', 'T', 'U', 'V', 'W'];

      // feuille cachée DONNEES : identité de l'UE + liste des étudiants (nom + matricule)
      const dn = xlSheet(await zip.file('xl/worksheets/sheet1.xml').async('string'));
      dn.set('A2', `${ctx.codeUE} ${ctx.titre.toLocaleUpperCase('fr')}`.trim());
      dn.set('B2', `${ctx.titre} / ${Array.from({length: ctx.n}, (_, i) => 'AA' + (i + 1)).join(' ')}`);
      if (ctx.s2Date) dn.set('B3', `2ème session : ${ctx.s2Date}`);   // reprise (ligne sous le titre) dans les feuilles d'affichage
      dn.set('C2', ctx.periods);
      dn.set('D2', ctx.teacher);
      dn.set('E2', ctx.year);
      ctx.rows.forEach((r, i) => { dn.set('G' + (i + 2), r.name); dn.set('H' + (i + 2), r.mat); });
      zip.file('xl/worksheets/sheet1.xml', dn.xml(), {createFolders: false});

      // feuille EBUS : acquis et notes (/100) des deux sessions
      const eb = xlSheet(await zip.file('xl/worksheets/sheet2.xml').async('string'));
      eb.aaCols(4, ctx.n); eb.aaCols(18, ctx.n);   // seulement les colonnes d'AA de l'UE
      ctx.rows.forEach((r, i) => {
        const row = 13 + i;
        for (let k = 0; k < ctx.n; k++) { eb.set(aaCols1[k] + row, r.s1[k]); eb.set(aaCols2[k] + row, r.s2[k]); }
        eb.set('N' + row, r.n1 === null ? '' : r.n1);
        eb.set('AA' + row, r.n2 === null ? '' : r.n2);
      });
      zip.file('xl/worksheets/sheet2.xml', eb.xml(), {createFolders: false});
      // feuilles d'affichage et récapitulatif : colonnes d'AA de l'UE (+ date de la 2e session)
      for (const [file, s1, s2] of [['sheet6', true, false], ['sheet7', false, true], ['sheet8', true, true]]) {
        const sh = xlSheet(await zip.file('xl/worksheets/' + file + '.xml').async('string'));
        if (s1) sh.aaCols(5, ctx.n);
        if (s2) { sh.aaCols(19, ctx.n); }
        zip.file('xl/worksheets/' + file + '.xml', sh.xml(), {createFolders: false});
      }
      zip.remove('xl/worksheets/_rels/sheet1.xml.rels');   // fichier de relations vide : inutile

      return zip.generateAsync({type: 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    }

    function saveBlobAs(blob, name) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    }

    async function validateByCouncil() {
      if (!isLoggedAdmin()) { alert("Seul un administrateur peut valider les points."); return; }
      if (roBlock()) return;
      if (cdeValidation) return;
      const ctx = cdeContext();
      if (ctx.error) { alert(ctx.error); return; }
      let msg = `Valider les points de « ${ctx.codeUE} » par le conseil des études ?\n\n• Le fichier ${cdeFileName(ctx)} est créé\n• L'encodage des points de cette UE est verrouillé (un admin peut annuler la validation)`;
      if (ctx.incomplete.length) msg += `\n\n⚠ Encodage incomplet pour ${new Set(ctx.incomplete).size} étudiant(s) :\n${[...new Set(ctx.incomplete)].slice(0, 8).join('\n')}${new Set(ctx.incomplete).size > 8 ? '\n…' : ''}`;
      if (ctx.noMat.length) msg += `\n\n⚠ Sans matricule (colonne vide dans l'Excel) :\n${ctx.noMat.slice(0, 8).join('\n')}${ctx.noMat.length > 8 ? '\n…' : ''}`;
      if (!confirm(msg)) return;
      let blob;
      try { blob = await buildCdeWorkbook(ctx); }
      catch (e) { alert("Fichier Excel non créé, la validation n'a PAS été enregistrée.\n\n" + ((e && e.message) || e)); return; }
      cdeValidation = {at: new Date().toISOString(), byName: teacherLabel(sessionUser), byEmail: sessionUser.email || ''};
      saveGrades(); flushGradeSave();
      renderCdeBar(); renderGradesTable();
      saveBlobAs(blob, cdeFileName(ctx));
    }

    async function downloadCdeExcel() {
      if (!isLoggedAdmin()) return;
      const ctx = cdeContext();
      if (ctx.error) { alert(ctx.error); return; }
      try { saveBlobAs(await buildCdeWorkbook(ctx), cdeFileName(ctx)); }
      catch (e) { alert("Fichier Excel non créé : " + ((e && e.message) || e)); }
    }

    function cancelCdeValidation() {
      if (!isLoggedAdmin() || !cdeValidation) return;
      if (roBlock()) return;
      if (!confirm("Annuler la validation du conseil des études ?\n\nL'encodage des points de cette UE sera de nouveau modifiable.")) return;
      cdeValidation = null;
      saveGrades(); flushGradeSave();
      renderCdeBar(); renderGradesTable();
    }

    // -------------------------------------------------------------
    // EXPORT GIPS : fichier d'import « Acquis » du programme de gestion des étudiants (disponible après validation du conseil)
    //  - reprend le fichier GIPS : feuille protégée, repères cachés (commentaires _pond, _pk…, colonne Z masquée) et propriétés du classeur
    //  - Z (_pk) = matricule de l'étudiant ; Z4 = dernière ligne d'étudiants ; « Cette feuille est validée » = Oui
    // -------------------------------------------------------------
    const GIPS_SCHOOL = {matricule: '2.197.038', sigle: 'CESNa', generateur: 'cesoa'};
    const GIPS_MAX_ROWS = 120;           // lignes 12 à 131 de la feuille

    function gipsFileName(ctx) {
      return `${GIPS_SCHOOL.matricule}-${ctx.year}-${ctx.codeUE}-Acquis-Sess1.xlsx`.replace(/[\\/:*?"<>|]+/g, '-');
    }

    // Prépare les lignes : une par étudiant, dans l'ordre alphabétique ; renvoie { error } si impossible
    function gipsContext() {
      const c = currentCourse() || {};
      const m = adminMetadata || {};
      const codeUE = String(m.codeUE || c.codeUE || '').trim();
      const titre = String(m.intituleUE || c.intituleUE || c.titre || courseTitle || '').trim();
      const periods = parseInt(String(m.periods || c.periodes || ''), 10) || 0;
      const mt = /^(\d+)-(\d+)-([A-Za-z])$/.exec(codeUE);
      const n = currentNbAA();
      if (!mt) return {error: `Le code UE « ${codeUE} » n'a pas la forme attendue (ex. 354-1-A).`};
      if (!periods) return {error: "Le nombre de périodes de l'UE est introuvable (ex. 90p)."};
      if (!n) return {error: "Les acquis d'apprentissage (AA) de l'UE ne sont pas encore renseignés."};
      if (!students.length) return {error: "Aucun étudiant dans cette UE."};
      if (students.length > GIPS_MAX_ROWS) return {error: `Le fichier GIPS prévoit au maximum ${GIPS_MAX_ROWS} étudiants ; cette UE en a ${students.length}.`};
      const sorted = students.slice().sort((a, b) => String(a.nom || '').localeCompare(String(b.nom || ''), 'fr', {sensitivity: 'base'}) ||
        String(a.prenom || '').localeCompare(String(b.prenom || ''), 'fr', {sensitivity: 'base'}));
      const noMat = [], incomplete = [];
      const rows = sorted.map(s => {
        const name = `${s.nom || ''} ${s.prenom || ''}`.replace(/\s+/g, ' ').trim();
        const mat = String(s.matricule || '').trim();
        if (!mat) noMat.push(name);
        const r = {name, pk: /^\d+$/.test(mat) ? parseInt(mat, 10) : mat, c1: '', d1: '', e: null, c2: '', d2: '', k: null};
        const st = computeAA(s.id, n);
        if (st.s1.state === 'abandon') { r.c1 = 'R'; r.d1 = 'Non Acquis'; r.c2 = 'R'; r.d2 = 'Non Acquis'; return r; }
        if (st.s1.result === 'reussite') { r.d1 = 'Acquis'; r.e = st.s1.note; return r; }
        if (st.s1.result === 'ajourne') {
          r.c1 = 'Aj'; r.d1 = 'Non Acquis';
          if (st.s2.result === 'acquis') { r.d2 = 'Acquis'; r.k = st.s2.note; }
          else if (st.s2.result === 'refus') { r.c2 = 'R'; r.d2 = 'Non Acquis'; }
          else incomplete.push(name);
          return r;
        }
        incomplete.push(name);
        return r;
      });
      return {codeUE, titre, periods, group: mt, teacher: String(m.teacher || c.enseignant || '').replace(/\s*\+\s*/g, ' ; ').trim(),
        year: String(m.academicYear || YEAR || '').trim(), rows, noMat, incomplete};
    }

    async function buildGipsWorkbook(ctx) {
      if (typeof JSZip === 'undefined') throw new Error("La bibliothèque JSZip n'est pas chargée (connexion Internet nécessaire).");
      const zip = await JSZip.loadAsync(GIPS_TEMPLATE_B64, {base64: true});
      const sh = xlSheet(await zip.file('xl/worksheets/sheet1.xml').async('string'));
      const P = ctx.periods, first = 12, count = ctx.rows.length, last = first + count - 1;
      const title = `${ctx.codeUE} ${ctx.titre.toLocaleUpperCase('fr')}`.trim();

      // en-tête de la feuille
      sh.set('C1', `Année scolaire : ${ctx.year}`);
      sh.set('A2', title);
      sh.set('A3', ctx.teacher);
      sh.set('F5', 'Oui');
      // repères cachés (colonne Z) : _pond, _idGroup, _firstDataRow, _lastDataRow, _org, _classe, _groupe, _UEName
      sh.set('Z1', P);
      sh.set('Z2', `0${ctx.group[2]}${ctx.group[1]}${ctx.group[3].toUpperCase()}`);
      sh.set('Z3', first);
      sh.set('Z4', last);
      sh.set('Z5', 1);
      sh.set('Z6', parseInt(ctx.group[1], 10));
      sh.set('Z7', ctx.group[3].toUpperCase());
      sh.set('Z8', title);
      // en-têtes « /90 » (formules) : valeur en cache
      ['F', 'H', 'L', 'N'].forEach(c => sh.setCache(c + '11', '/' + P));

      const pts = v => (v === null || v === '' || v === undefined) ? 'X' : Math.round((v / 100 * P + 1e-9) * 10) / 10;
      for (let r = first; r < first + GIPS_MAX_ROWS; r++) {
        const s = ctx.rows[r - first] || null;
        if (s) {
          sh.set('A' + r, r - first + 1); sh.set('B' + r, s.name);
          sh.set('C' + r, s.c1); sh.set('D' + r, s.d1);
          sh.set('E' + r, s.e === null ? '' : s.e); sh.set('G' + r, s.e === null ? '' : s.e);
          sh.set('I' + r, s.c2); sh.set('J' + r, s.d2);
          sh.set('K' + r, s.k === null ? '' : s.k); sh.set('M' + r, s.k === null ? '' : s.k);
          sh.set('Z' + r, s.pk);
        }
        // points sur la pondération : formules du fichier GIPS, valeurs recalculées pour les lecteurs qui ne recalculent pas
        sh.setCache('F' + r, pts(s && s.e)); sh.setCache('H' + r, pts(s && s.e));
        sh.setCache('L' + r, pts(s && s.k)); sh.setCache('N' + r, pts(s && s.k));
      }
      zip.file('xl/worksheets/sheet1.xml', sh.xml(), {createFolders: false});

      // nom de la feuille = code UE
      let wbx = await zip.file('xl/workbook.xml').async('string');
      const sheetName = ctx.codeUE.replace(/[\[\]:*?\/\\]/g, '-').slice(0, 31);
      wbx = wbx.replace(/(<sheet [^>]*?name=")[^"]*(")/, `$1${escapeHtml(sheetName)}$2`);
      zip.file('xl/workbook.xml', wbx, {createFolders: false});

      // propriétés personnalisées lues par GIPS
      const dt = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
      const FM = '{D5CDD505-2E9C-101B-9397-08002B2CF9AE}';
      const props = [['Année scolaire', 'lpwstr', ctx.year], ['ClasOrgGrp', 'lpwstr', ctx.codeUE], ['Date génération', 'filetime', dt],
        ['Enseignant', 'lpwstr', '??'], ['Matricule école', 'lpwstr', GIPS_SCHOOL.matricule], ['Responsable génération', 'lpwstr', GIPS_SCHOOL.generateur],
        ['Responsable importation', 'lpwstr', '??'], ['Sigle école', 'lpwstr', GIPS_SCHOOL.sigle], ['TypeFichier', 'r8', '2'], ['TypeSession', 'r8', '1']];
      zip.file('docProps/custom.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
        props.map((p, i) => `<property fmtid="${FM}" pid="${i + 2}" name="${escapeHtml(p[0])}"><vt:${p[1]}>${escapeHtml(String(p[2]))}</vt:${p[1]}></property>`).join('') + '</Properties>', {createFolders: false});

      return zip.generateAsync({type: 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    }

    async function exportGips() {
      if (!isLoggedAdmin()) { alert("Seul un administrateur peut exporter vers GIPS."); return; }
      if (!cdeValidation) { alert("L'export GIPS n'est possible qu'après la validation par le conseil des études."); return; }
      const ctx = gipsContext();
      if (ctx.error) { alert(ctx.error); return; }
      if (ctx.noMat.length) { alert(`Export GIPS impossible : matricule manquant (il identifie l'étudiant dans GIPS) pour :\n${ctx.noMat.slice(0, 10).join('\n')}${ctx.noMat.length > 10 ? '\n…' : ''}`); return; }
      if (ctx.incomplete.length && !confirm(`⚠ Encodage incomplet pour ${ctx.incomplete.length} étudiant(s) (ligne laissée sans résultat) :\n${ctx.incomplete.slice(0, 8).join('\n')}${ctx.incomplete.length > 8 ? '\n…' : ''}\n\nExporter quand même ?`)) return;
      try { saveBlobAs(await buildGipsWorkbook(ctx), gipsFileName(ctx)); }
      catch (e) { alert("Fichier GIPS non créé : " + ((e && e.message) || e)); }
    }

    function escapeHtml(str) {
      if (!str) return '';
      return String(str).replace(/[&<>"']/g, function (m) {
        return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[m];
      });
    }
  
