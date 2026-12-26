    // ----- Grilles d'évaluation individuelles : une copie de la grille Excel de l'UE par étudiant (nom + acquis + décision) -----
    function gridCellText(c, sst) {
      const t = c.getAttribute('t');
      if (t === 'inlineStr') return Array.from(c.getElementsByTagName('t')).map(x => x.textContent).join('');
      const v = c.getElementsByTagName('v')[0];
      if (!v) return '';
      return t === 's' ? (sst[parseInt(v.textContent, 10)] || '') : v.textContent;
    }
    function gridNorm(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(); }
    // Repère dans la grille : cellule du nom, lignes des AA, colonnes des sessions, ligne de décision
    function gridScan(sheetXml, sst) {
      const doc = new DOMParser().parseFromString(sheetXml, 'application/xml');
      if (doc.getElementsByTagName('parsererror').length) throw new Error("Grille Excel illisible");
      const info = {name: null, aaRows: {}, critRows: [], c1: null, c2: null, decRow: null, totCol: null};
      const merges = Array.from(doc.getElementsByTagName('mergeCell')).map(m => m.getAttribute('ref'));
      const split = ref => { const m = ref.match(/^([A-Z]+)(\d+)$/); return {col: m[1], row: +m[2]}; };
      let hdrRow = null, ueRow = null;
      const filled = new Set();
      for (const c of Array.from(doc.getElementsByTagName('c'))) {
        const ref = c.getAttribute('r'), {col, row} = split(ref), tx = gridNorm(gridCellText(c, sst));
        if (!tx) continue;
        filled.add(ref);
        if (col === 'A' && tx === 'ue' && ueRow === null) ueRow = row;
        const after = () => {   // cellule qui suit l'étiquette (et sa fusion éventuelle)
          const mg = merges.map(r => r.split(':')).find(([a]) => a === ref);
          const endCol = mg ? split(mg[1]).col : col;
          let n = xlColNum(endCol) + 1, L = ''; while (n > 0) { const r = (n - 1) % 26; L = String.fromCharCode(65 + r) + L; n = Math.floor((n - 1) / 26); }
          return L + row;
        };
        if (!info.name && /nom.*etudiant/.test(tx) && col === 'A') info.name = after();
        if (!info.teacher && /^nom.*charge.*cours/.test(tx)) info.teacher = after();
        if (!info.year && /^annee scolaire/.test(tx)) info.year = after();
        const m = col === 'A' && tx.match(/^acquis d.?apprentissage\s*(\d+)/);
        if (m && !info.aaRows[+m[1]]) info.aaRows[+m[1]] = row;
        if (col === 'A' && /^criteres?\s*\d+/.test(tx)) info.critRows.push(row);
        if (/reussite ou ajournement/.test(tx)) { info.c1 = col; hdrRow = row; }
        if (/reussite ou refus/.test(tx)) info.c2 = col;
        if (tx === 'total' && hdrRow === row) info.totCol = col;
      }
      if (hdrRow) info.decRow = hdrRow + 1;
      // en-tête « UE | numéro | intitulé »
      if (ueRow !== null) { info.ueNum = 'B' + ueRow; info.ueTitle = 'C' + ueRow; }
      // chaque ligne « Critère » appartient à l'AA qui la précède
      const aaSorted = Object.entries(info.aaRows).map(([k, r]) => ({k: +k, r})).sort((a, b) => a.r - b.r);
      info.crit = {};
      info.critRows.forEach(r => { const a = aaSorted.filter(x => x.r < r).pop(); if (a) (info.crit[a.k] = info.crit[a.k] || []).push(r); });
      // « TOTAL » placé après les colonnes de décision (même ligne d'en-tête)
      if (hdrRow && !info.totCol) for (const c of Array.from(doc.getElementsByTagName('c'))) { const {col, row} = split(c.getAttribute('r')); if (row === hdrRow && gridNorm(gridCellText(c, sst)) === 'total') info.totCol = col; }
      return info;
    }
    // -------------------------------------------------------------
    // DOCUMENTS D'AJOURNEMENT : un .docx par étudiant ajourné (1re session), dans un ZIP.
    // Modèle « Motivation d'une décision d'ajournement » intégré ; AA réussis barrés, AA à représenter cochés.
    // N'écrit rien dans les données : lecture seule des points.
    // -------------------------------------------------------------
    const AJ_W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const AJ_W14 = 'http://schemas.microsoft.com/office/word/2010/wordml';

    function ajB64ToBytes(b64) {
      const bin = atob(b64), out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    function ajParaText(p) { return Array.from(p.getElementsByTagNameNS(AJ_W, 't')).map(t => t.textContent).join(''); }
    function ajSetRunText(r, txt) {
      const ts = r.getElementsByTagNameNS(AJ_W, 't');
      ts[0].textContent = txt;
      ts[0].setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
      for (let i = ts.length - 1; i > 0; i--) ts[i].parentNode.removeChild(ts[i]);
    }
    function ajCleanIds(p) { ['paraId', 'textId'].forEach(a => p.removeAttributeNS(AJ_W14, a)); }
    function ajStrike(r) {
      const doc = r.ownerDocument;
      let rPr = r.getElementsByTagNameNS(AJ_W, 'rPr')[0];
      if (!rPr) { rPr = doc.createElementNS(AJ_W, 'w:rPr'); r.insertBefore(rPr, r.firstChild); }
      const st = doc.createElementNS(AJ_W, 'w:strike');
      const np = Array.from(rPr.children).find(e => e.localName === 'noProof');
      if (np) rPr.insertBefore(st, np); else rPr.appendChild(st);
    }

    // Construit un document pour un étudiant. ctx = {year, titre, periodes, code, situation, labels[], failed[] (booléens), student}
    function ajBuildXml(xml, ctx) {
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      const body = doc.getElementsByTagNameNS(AJ_W, 'body')[0];
      const paras = () => Array.from(body.getElementsByTagNameNS(AJ_W, 'p'));
      const find = pred => paras().find(pred);
      const lastRun = p => { const rs = Array.from(p.children).filter(e => e.localName === 'r'); return rs[rs.length - 1]; };

      // année académique
      const pYear = find(p => /^ANNEE ACADEMIQUE/.test(ajParaText(p)));
      if (pYear) { const r = lastRun(pYear).cloneNode(true); ajSetRunText(r, ctx.year); pYear.appendChild(r); }
      // UE
      const setConst = (old, val) => { const p = find(p => ajParaText(p).trim() === old); if (p) ajSetRunText(lastRun(p), val); };
      setConst('ANALYSE FONCTIONNELLE APPLIQUEE A L’E-BUSINESS', ctx.titre.toLocaleUpperCase('fr'));
      setConst('40', ctx.periodes);
      setConst('753485U32D1', ctx.code);
      // nom complet de l'étudiant (paragraphe vide qui suit « Attestons que »)
      const pAtt = find(p => /^Attestons que/.test(ajParaText(p)));
      if (pAtt) {
        const pn = pAtt.nextElementSibling;
        const r = lastRun(pAtt).cloneNode(true);
        ajSetRunText(r, ctx.student);
        const rPr = r.getElementsByTagNameNS(AJ_W, 'rPr')[0];
        if (rPr) rPr.appendChild(doc.createElementNS(AJ_W, 'w:b'));
        if (pn && pn.localName === 'p' && !ajParaText(pn)) pn.appendChild(r); else pAtt.parentNode.insertBefore((() => { const p = pAtt.cloneNode(false); p.appendChild(r); return p; })(), pAtt.nextSibling);
      }
      // groupe 1 (« ne maîtrise pas ») : modèle = ligne AA sans case ; groupe 2 : ligne AA avec case à cocher
      const all = paras();
      const box = all.filter(p => /^☐\s*AA\d/.test(ajParaText(p)) || (p.getElementsByTagNameNS(AJ_W14, 'checkbox').length && /AA\d/.test(ajParaText(p))));
      const plain = all.filter(p => /^AA\d+\s*-/.test(ajParaText(p)) && !box.includes(p));
      const intros = all.filter(p => /^face à une situation/i.test(ajParaText(p)));
      if (!plain.length || !box.length) throw new Error("Modèle d'ajournement inattendu (lignes AA introuvables).");
      const plainModel = plain[0].cloneNode(true), boxModel = box[0].cloneNode(true);
      const anchor1 = plain[0].previousElementSibling, anchor2 = box[0].previousElementSibling;
      plain.concat(box).forEach(p => p.parentNode.removeChild(p));
      // phrases d'introduction
      intros.forEach(p => {
        if (ctx.situation) ajSetRunText(lastRun(p), ctx.situation);
        else if (p.parentNode) p.parentNode.removeChild(p);
      });
      // convocation (« En date du… ») et remarques : champs saisis, points de suspension conservés si laissés vides
      const D = '…………………';
      const pDate = find(p => /^En date du/.test(ajParaText(p)));
      if (pDate) {
        const rs = Array.from(pDate.children).filter(e => e.localName === 'r');
        const hh = ctx.heure ? `à ${ctx.heure}` : 'à ……H …….';
        ajSetRunText(rs[0], `En date du ${ctx.date || D} ${hh} au local ${ctx.local || '……….'}, à ${ctx.adresse || '…………………………....(adresse)'}`);
        rs.slice(1).forEach(r => pDate.removeChild(r));
      }
      const pRem = find(p => /^Remarques/.test(ajParaText(p)));
      if (pRem && ctx.remarques) ajSetRunText(lastRun(pRem), `Remarques\u00a0: ${ctx.remarques}`);
      let after1 = anchor1, after2 = anchor2, uid = 1000;
      ctx.labels.forEach((lab, i) => {
        const txt = `AA${i + 1} - ${lab}`;
        // 1) liste des AA : réussis barrés, ratés conservés tels quels
        const a = plainModel.cloneNode(true); ajCleanIds(a);
        const ra = lastRun(a); ajSetRunText(ra, txt);
        if (!ctx.failed[i]) ajStrike(ra);
        after1.parentNode.insertBefore(a, after1.nextSibling); after1 = a;
        // 2) à représenter : seuls les ratés sont cochés
        const b = boxModel.cloneNode(true); ajCleanIds(b);
        const idEl = b.getElementsByTagNameNS(AJ_W, 'id')[0]; if (idEl) idEl.setAttributeNS(AJ_W, 'w:val', String(-(++uid)));
        const chk = b.getElementsByTagNameNS(AJ_W14, 'checked')[0];
        const cell = b.getElementsByTagNameNS(AJ_W, 'sdtContent')[0];
        if (ctx.failed[i]) { if (chk) chk.setAttributeNS(AJ_W14, 'w14:val', '1'); if (cell) cell.getElementsByTagNameNS(AJ_W, 't')[0].textContent = '☒'; }
        ajSetRunText(lastRun(b), ' ' + txt);
        after2.parentNode.insertBefore(b, after2.nextSibling); after2 = b;
      });
      return new XMLSerializer().serializeToString(doc);
    }


    // Modèle « Motivation d'une décision de refus » (2e session) : même principe, tableau AA / motivation
    function refBuildXml(xml, ctx) {
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      const body = doc.getElementsByTagNameNS(AJ_W, 'body')[0];
      const paras = () => Array.from(body.getElementsByTagNameNS(AJ_W, 'p'));
      const find = pred => paras().find(pred);
      const lastRun = p => { const rs = Array.from(p.children).filter(e => e.localName === 'r'); return rs[rs.length - 1]; };
      const pYear = find(p => /^ANNEE ACADEMIQUE/.test(ajParaText(p)));
      if (pYear) { const r = lastRun(pYear).cloneNode(true); ajSetRunText(r, ctx.year); pYear.appendChild(r); }
      const setConst = (old, val) => { const p = find(p => ajParaText(p).trim() === old); if (p) ajSetRunText(lastRun(p), val); };
      setConst('E-COMMERCE', ctx.titre.toLocaleUpperCase('fr'));
      setConst('90', ctx.periodes);
      setConst('714502U32D2', ctx.code);
      const pAtt = find(p => /^Attestons que/.test(ajParaText(p)));
      if (pAtt) {
        const pn = pAtt.nextElementSibling, r = lastRun(pAtt).cloneNode(true);
        ajSetRunText(r, ctx.student);
        const rPr = r.getElementsByTagNameNS(AJ_W, 'rPr')[0];
        if (rPr) rPr.appendChild(doc.createElementNS(AJ_W, 'w:b'));
        if (pn && pn.localName === 'p' && !ajParaText(pn)) pn.appendChild(r); else pAtt.parentNode.insertBefore((() => { const p = pAtt.cloneNode(false); p.appendChild(r); return p; })(), pAtt.nextSibling);
      }
      // tableau : colonne de gauche = AA (réussis barrés, ratés conservés), colonne de droite = motivation
      const aaP = paras().filter(p => /^AA\d+\s*-/.test(ajParaText(p)));
      if (!aaP.length) throw new Error("Modèle de refus inattendu (lignes AA introuvables).");
      const cell = aaP[0].parentNode, model = aaP[0].cloneNode(true);
      const inCell = Array.from(cell.children).filter(e => e.localName === 'p');
      const introP = inCell.find(p => /^(face à|à partir d)/i.test(ajParaText(p)));
      const introModel = introP ? introP.cloneNode(true) : null;
      const blankP = inCell.find(p => !ajParaText(p)), blankModel = blankP ? blankP.cloneNode(true) : null;
      inCell.forEach(p => cell.removeChild(p));
      if (ctx.situation && introModel) {
        ajCleanIds(introModel); ajSetRunText(lastRun(introModel), ctx.situation); cell.appendChild(introModel);
        if (blankModel) { const b = blankModel.cloneNode(true); ajCleanIds(b); cell.appendChild(b); }
      }
      ctx.labels.forEach((lab, i) => {
        const a = model.cloneNode(true); ajCleanIds(a);
        const ra = lastRun(a); ajSetRunText(ra, `AA${i + 1} - ${lab}`);
        if (!ctx.failed[i]) ajStrike(ra);
        cell.appendChild(a);
      });
      if (ctx.motivation) {
        const tc2 = cell.nextElementSibling;
        const pm = tc2 && Array.from(tc2.children).find(e => e.localName === 'p');
        if (pm) {
          const r = doc.createElementNS(AJ_W, 'w:r'), t = doc.createElementNS(AJ_W, 'w:t');
          t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve'); t.textContent = ctx.motivation;
          const rp = lastRun(model).getElementsByTagNameNS(AJ_W, 'rPr')[0];   // même police que le reste du tableau
          if (rp) r.appendChild(rp.cloneNode(true));
          r.appendChild(t); pm.appendChild(r);
        }
      }
      const pRem = find(p => /^Remarques/.test(ajParaText(p)));
      if (pRem && ctx.remarques) ajSetRunText(lastRun(pRem), `Remarques particulières : ${ctx.remarques}`);
      const pLe = find(p => /^le\s*,\s*$/.test(ajParaText(p)));
      if (pLe && ctx.dateDecision) {
        const rs = Array.from(pLe.children).filter(e => e.localName === 'r');
        ajSetRunText(rs[0], `le ${ctx.dateDecision},`); rs.slice(1).forEach(r => pLe.removeChild(r));
      }
      return new XMLSerializer().serializeToString(doc);
    }

    async function generateAjournementDocs(ev) {
      if (!sessionUser) { showGradeNotice("Connectez-vous pour générer les documents d'ajournement."); return; }
      if (!ensureCourseSelected()) return;
      if (typeof JSZip === 'undefined') { showGradeNotice("La bibliothèque JSZip n'est pas chargée (connexion Internet nécessaire)."); return; }
      const n = currentNbAA(), c = currentCourse();
      const labels = currentAALabels();
      if (!c || !n) { showGradeNotice("Indiquez d'abord les acquis d'apprentissage de l'UE (dépôt du dossier pédagogique ou « Modifier les AA »)."); return; }
      if (labels.length < n) { showGradeNotice("Le texte des acquis d'apprentissage est incomplet : complétez-le avec « Modifier les AA »."); return; }
      const nA = students.filter(s => !abandonedStudents[s.id] && computeAA(s.id, n).s1.result === 'ajourne').length;
      const nR = students.filter(s => !abandonedStudents[s.id] && computeAA(s.id, n).s2.result === 'refus').length;
      if (!nA && !nR) { showGradeNotice("Aucun étudiant ajourné (1re session) ni en refus (2e session) dans cette UE : rien à générer."); return; }
      ajOpenForm(c);
    }

    // Formulaire de saisie (remplace les fenêtres successives)
    function ajOpenForm(c) {
      let box = document.getElementById('ajModal');
      if (!box) {
        box = document.createElement('div');
        box.id = 'ajModal';
        box.className = 'fixed inset-0 z-50 bg-black/50 hidden flex items-center justify-center p-4';
        const f = (id, label, ph, extra) => `<label class="block text-[11px] font-semibold text-slate-600 mb-0.5">${label}</label>${extra === 'ta' ? `<textarea id="${id}" rows="2" placeholder="${ph}" class="w-full border border-slate-300 rounded px-2 py-1 text-xs mb-2 outline-none focus:border-blue-600"></textarea>` : `<input id="${id}" type="${extra || 'text'}" placeholder="${ph}" class="w-full border border-slate-300 rounded px-2 py-1 text-xs mb-2 outline-none focus:border-blue-600">`}`;
        box.innerHTML = `<div class="bg-white rounded-lg shadow-2xl border-4 border-[#0a3a60] w-full max-w-xl max-h-[92vh] overflow-auto">
          <div class="bg-[#0a3a60] text-white px-4 py-2 font-bold text-sm">Documents d'ajournement / de refus</div>
          <div class="p-4">
            <div class="flex flex-wrap gap-4 mb-1 text-xs font-semibold">
              <label class="flex items-center gap-1"><input type="radio" name="ajType" value="ajourne" onchange="ajTypeChanged()"> Ajournement <span class="font-normal text-slate-500">(1re session)</span></label>
              <label class="flex items-center gap-1"><input type="radio" name="ajType" value="refus" onchange="ajTypeChanged()"> Refus <span class="font-normal text-slate-500">(2e session)</span></label>
            </div>
            <div id="ajCount" class="text-xs text-slate-700 mb-2"></div>
            <div class="text-[11px] font-bold text-[#0a3a60] uppercase mb-1">Unité d'enseignement (mémorisé avec le cours)</div>
            ${f('ajAnnee', 'Année académique', '2026-2027')}
            ${f('ajCode', 'Numéro de code officiel', 'ex. 753485U32D1')}
            ${f('ajSituation', 'Phrase d\'introduction des acquis d\'apprentissage (vide = aucune)', 'face à une situation concrète de la vie professionnelle…', 'ta')}
            <div id="ajBlkRef" class="hidden">
              <div class="text-[11px] font-bold text-[#0a3a60] uppercase mb-1 mt-1">Décision de refus (laissez vide = à compléter à la main dans Word)</div>
              ${f('ajMotivation', 'Motivation (même texte pour tous les étudiants)', 'ex. résultats insuffisants aux épreuves de 2e session', 'ta')}
              <div class="grid grid-cols-2 gap-x-3"><div>${f('ajDecDate', 'Fait à Jambes, le', '', 'date')}</div></div>
            </div>
            <div id="ajBlkConv">
            <div class="text-[11px] font-bold text-[#0a3a60] uppercase mb-1 mt-1">Convocation (laissez vide = à compléter à la main dans Word)</div>
            <div class="grid grid-cols-2 gap-x-3">
              <div>${f('ajDate', 'En date du', '', 'date')}</div>
              <div>${f('ajHeure', 'À (heure)', '', 'time')}</div>
              <div>${f('ajLocal', 'Au local', 'ex. 2.14')}</div>
              <div>${f('ajAdresse', 'Adresse', 'rue d\'Enhaive 158, 5100 Jambes')}</div>
            </div></div>
            ${f('ajRemarques', 'Remarques', 'ex. se munir de sa carte d\'étudiant', 'ta')}
            <div class="flex justify-end gap-2 mt-2">
              <button type="button" onclick="document.getElementById('ajModal').classList.add('hidden')" class="px-3 py-1.5 bg-slate-200 hover:bg-slate-300 rounded text-xs font-semibold">Annuler</button>
              <button type="button" id="ajGo" onclick="ajSubmit()" class="px-3 py-1.5 bg-[#0a3a60] hover:bg-blue-900 text-white rounded text-xs font-bold">Générer le ZIP</button>
            </div>
          </div></div>`;
        document.body.appendChild(box);
      }
      const L = window.ajLast || (window.ajLast = {});
      const set = (id, v) => { document.getElementById(id).value = v || ''; };
      const yr = [L.annee, adminMetadata && adminMetadata.academicYear, YEAR].map(v => String(v || '').trim()).find(v => v) || '';
      set('ajAnnee', yr); set('ajCode', c.codeOfficiel); set('ajSituation', c.aaSituation);
      set('ajMotivation', L.motivation); set('ajDecDate', L.decDateIso);
      const nAj = students.filter(s => !abandonedStudents[s.id] && computeAA(s.id, currentNbAA()).s1.result === 'ajourne').length;
      const nRf = students.filter(s => !abandonedStudents[s.id] && computeAA(s.id, currentNbAA()).s2.result === 'refus').length;
      let typ = L.type || (nRf ? 'refus' : 'ajourne');
      if (typ === 'refus' && !nRf) typ = 'ajourne'; else if (typ === 'ajourne' && !nAj) typ = 'refus';
      document.querySelectorAll('input[name="ajType"]').forEach(r => { r.checked = r.value === typ; });
      box.dataset.nA = nAj; box.dataset.nR = nRf;
      set('ajDate', L.dateIso); set('ajHeure', L.heureIso); set('ajLocal', L.local); set('ajAdresse', L.adresse); set('ajRemarques', L.remarques);
      ajTypeChanged();
      box.classList.remove('hidden');
    }
    function ajTypeChanged() {
      const box = document.getElementById('ajModal'), r = document.querySelector('input[name="ajType"]:checked'), refus = !!r && r.value === 'refus';
      document.getElementById('ajBlkRef').classList.toggle('hidden', !refus);
      document.getElementById('ajBlkConv').classList.toggle('hidden', refus);
      document.getElementById('ajCount').textContent = refus
        ? `Un document de refus par étudiant en échec en 2e session : ${box.dataset.nR || 0} étudiant(s).`
        : `Un document par étudiant ajourné (1re session) : ${box.dataset.nA || 0} étudiant(s).`;
    }

    function ajSubmit() {
      const g = id => document.getElementById(id).value.trim();
      const L = window.ajLast || (window.ajLast = {});
      const rt = document.querySelector('input[name="ajType"]:checked'); L.type = rt ? rt.value : 'ajourne';
      L.motivation = g('ajMotivation'); L.decDateIso = g('ajDecDate');
      const dm = L.decDateIso.match(/^(\d{4})-(\d{2})-(\d{2})$/); L.decDate = dm ? `${dm[3]}/${dm[2]}/${dm[1]}` : L.decDateIso;
      L.annee = g('ajAnnee'); L.dateIso = g('ajDate'); L.heureIso = g('ajHeure'); L.local = g('ajLocal'); L.adresse = g('ajAdresse'); L.remarques = g('ajRemarques');
      const m = L.dateIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      L.date = m ? `${m[3]}/${m[2]}/${m[1]}` : L.dateIso;
      L.heure = L.heureIso.replace(':', 'h');
      const c = currentCourse();
      const code = g('ajCode'), situation = g('ajSituation');
      if (c && !roBlock() && (code !== String(c.codeOfficiel || '') || situation !== String(c.aaSituation === undefined ? '' : c.aaSituation) || c.aaSituation === undefined)) {
        upsertCourse(Object.assign({}, c, {codeOfficiel: code, aaSituation: situation}));
      }
      document.getElementById('ajModal').classList.add('hidden');
      return ajRun({code, situation});
    }

    async function ajRun(v) {
      const n = currentNbAA(), c = currentCourse();
      const labels = currentAALabels();
      const L = window.ajLast || {}, refus = L.type === 'refus';
      const failedStudents = students.filter(s => !abandonedStudents[s.id] && (refus ? computeAA(s.id, n).s2.result === 'refus' : computeAA(s.id, n).s1.result === 'ajourne'));
      const code = v.code, situation = v.situation;
      if (!failedStudents.length) { showGradeNotice(refus ? "Aucun étudiant en refus (2e session) : rien à générer." : "Aucun étudiant ajourné (1re session) : rien à générer."); return; }
      try {
        const src = await JSZip.loadAsync(ajB64ToBytes(refus ? REF_TEMPLATE_B64 : AJ_TEMPLATE_B64));
        const xml = await src.file('word/document.xml').async('string');
        const files = {};
        for (const [nm, f] of Object.entries(src.files)) if (!f.dir && nm !== 'word/document.xml') files[nm] = await f.async('uint8array');
        const m = adminMetadata || {};
        const titre = String(m.intituleUE || c.intituleUE || c.titre || courseTitle || '').trim();
        const periodes = String(c.periodes || '').replace(/\s*p\s*$/i, '').trim();
        const year = L.annee;
        const sorted = failedStudents.slice().sort((a, b) => String(a.nom || '').localeCompare(String(b.nom || ''), 'fr', {sensitivity: 'base'}) ||
          String(a.prenom || '').localeCompare(String(b.prenom || ''), 'fr', {sensitivity: 'base'}));
        const out = new JSZip(), used = new Set();
        for (const s of sorted) {
          const nomAff = `${String(s.nom || '').toLocaleUpperCase('fr')} ${s.prenom || ''}`.replace(/\s+/g, ' ').trim();
          const aa = computeAA(s.id, n), g = refus ? aa.s2.cells : aa.s1.cells;
          const failed = g.map(v => v === 'n' || v === 'p');
          const ctxd = {year, titre, periodes, code, situation, labels: labels.slice(0, n), failed, student: nomAff, date: L.date, heure: L.heure, local: L.local, adresse: L.adresse, remarques: L.remarques, motivation: L.motivation, dateDecision: L.decDate};
          const x = refus ? refBuildXml(xml, ctxd) : ajBuildXml(xml, ctxd);
          const z = new JSZip();
          for (const [nm, data] of Object.entries(files)) z.file(nm, data, {createFolders: false});
          z.file('word/document.xml', x, {createFolders: false});
          const blob = await z.generateAsync({type: 'uint8array', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
          let base = `${nomAff}_${refus ? 'Refus' : 'Ajournement'}`.replace(/[\\/:*?"<>|]+/g, '-').trim(), nm = base, k = 2;
          while (used.has(nm.toLowerCase())) nm = `${base} (${k++})`;
          used.add(nm.toLowerCase());
          out.file(nm + '.docx', blob, {createFolders: false, compression: 'STORE'});
        }
        const zblob = await out.generateAsync({type: 'blob', mimeType: 'application/zip'});
        const zname = `${refus ? 'Refus' : 'Ajournements'}_${String(titre || 'UE').replace(/[\\/:*?"<>|'’]+/g, '-').trim().slice(0, 30).trim()}.zip`;   // nom court : chemins OneDrive/Windows limités en longueur
        saveBlobAs(zblob, zname);
        showGradeNotice(`✔ ${sorted.length} document(s) ${refus ? 'de refus' : "d'ajournement"} créé(s) dans « ${zname} »` + (code ? '' : ' — le numéro de code officiel est resté vide.'));
      } catch (e) {
        console.error(e);
        showGradeNotice("Impossible de créer les documents : " + (e && e.message ? e.message : e));
      }
    }

    async function handleGridFile(file) {
      if (!file) return;
      if (!sessionUser) { showGradeNotice("Connectez-vous pour générer les grilles."); return; }
      if (!ensureCourseSelected()) return;
      if (!/\.xlsx$/i.test(file.name)) { showGradeNotice("Déposez la grille d'évaluation au format Excel (.xlsx)."); return; }
      if (typeof JSZip === 'undefined') { showGradeNotice("La bibliothèque JSZip n'est pas chargée (connexion Internet nécessaire)."); return; }
      if (!students.length) { showGradeNotice("Aucun étudiant dans cette UE."); return; }
      showGradeNotice(`Création des grilles à partir de « ${file.name} »…`);
      try {
        const src = await JSZip.loadAsync(await file.arrayBuffer());
        // feuille à remplir : la première du classeur
        let sheetPath = 'xl/worksheets/sheet1.xml';
        try {
          const wb = new DOMParser().parseFromString(await src.file('xl/workbook.xml').async('string'), 'application/xml');
          const rid = wb.getElementsByTagName('sheet')[0].getAttribute('r:id');
          const rels = new DOMParser().parseFromString(await src.file('xl/_rels/workbook.xml.rels').async('string'), 'application/xml');
          const rel = Array.from(rels.getElementsByTagName('Relationship')).find(r => r.getAttribute('Id') === rid);
          if (rel) sheetPath = 'xl/' + rel.getAttribute('Target').replace(/^\/?(xl\/)?/, '');
        } catch (e) { /* on garde sheet1 */ }
        if (!src.file(sheetPath)) throw new Error("Feuille de la grille introuvable.");
        const sheetXml = await src.file(sheetPath).async('string');
        let sst = [];
        if (src.file('xl/sharedStrings.xml')) {
          const sd = new DOMParser().parseFromString(await src.file('xl/sharedStrings.xml').async('string'), 'application/xml');
          sst = Array.from(sd.getElementsByTagName('si')).map(si => Array.from(si.getElementsByTagName('t')).map(t => t.textContent).join(''));
        }
        const info = gridScan(sheetXml, sst);
        if (!info.name) throw new Error("Cellule « Nom et prénom de l'étudiant » introuvable dans la grille.");
        const files = {};
        for (const [nm, f] of Object.entries(src.files)) if (!f.dir) files[nm] = await f.async('uint8array');
        // style « NA » : fond orange (copie des styles des cellules concernées, bordures conservées)
        const tplSheet = xlSheet(sheetXml);
        let orangeOf = null;
        if (files['xl/styles.xml']) {
          const sdoc = new DOMParser().parseFromString(new TextDecoder().decode(files['xl/styles.xml']), 'application/xml');
          const q = n => sdoc.getElementsByTagName(n)[0];
          const fills = q('fills'), fonts = q('fonts'), xfs = q('cellXfs');
          if (fills && fonts && xfs) {
            const NSs = sdoc.documentElement.namespaceURI;
            const fill = sdoc.createElementNS(NSs, 'fill'), pf = sdoc.createElementNS(NSs, 'patternFill'), fg = sdoc.createElementNS(NSs, 'fgColor'), bg = sdoc.createElementNS(NSs, 'bgColor');
            pf.setAttribute('patternType', 'solid'); fg.setAttribute('rgb', 'FFFFC000'); bg.setAttribute('indexed', '64');
            pf.appendChild(fg); pf.appendChild(bg); fill.appendChild(pf); fills.appendChild(fill);
            const fillId = fills.children.length - 1; fills.setAttribute('count', String(fills.children.length));
            const cache = {};
            const aa0 = Object.values(info.aaRows)[0], refSt = info.c1 && aa0 ? parseInt(tplSheet.getStyle(info.c1 + aa0), 10) || 0 : 0;
            const refFont = parseInt(xfs.children[refSt].getAttribute('fontId'), 10) || 0;   // police des cases A/NA de la ligne AA
            orangeOf = (s, orange) => {   // même case (bordures conservées) : centrée, police de la ligne AA ; fond orange pour NA
              s = parseInt(s, 10) || 0;
              const key = s + '|' + (orange ? 1 : 0);
              if (cache[key] !== undefined) return cache[key];
              const xf = xfs.children[s].cloneNode(true);
              let fontId = refFont;
              if (orange) {   // texte brun foncé gras, lisible sur l'orange
                const font = fonts.children[refFont].cloneNode(true);
                Array.from(font.children).filter(e => e.localName === 'color').forEach(e => font.removeChild(e));
                const col = sdoc.createElementNS(NSs, 'color'); col.setAttribute('rgb', 'FF5C3D00');
                const szEl = Array.from(font.children).find(e => e.localName === 'sz');
                font.insertBefore(col, szEl ? szEl.nextSibling : font.firstChild);
                if (!Array.from(font.children).some(e => e.localName === 'b')) font.insertBefore(sdoc.createElementNS(NSs, 'b'), font.firstChild);
                fonts.appendChild(font); fonts.setAttribute('count', String(fonts.children.length));
                fontId = fonts.children.length - 1;
                xf.setAttribute('fillId', String(fillId)); xf.setAttribute('applyFill', '1');
              }
              xf.setAttribute('fontId', String(fontId)); xf.setAttribute('applyFont', '1');
              let al = Array.from(xf.children).find(e => e.localName === 'alignment');
              if (!al) { al = sdoc.createElementNS(NSs, 'alignment'); xf.insertBefore(al, xf.firstChild); }
              al.setAttribute('horizontal', 'center'); al.setAttribute('vertical', 'center'); xf.setAttribute('applyAlignment', '1');
              xfs.appendChild(xf); xfs.setAttribute('count', String(xfs.children.length));
              return (cache[key] = xfs.children.length - 1);
            };
            // préparer tous les styles utiles avant de figer styles.xml
            const refs = [];
            [info.c1, info.c2].forEach(c => { if (c) { Object.values(info.aaRows).forEach(r => refs.push(c + r)); info.critRows.forEach(r => refs.push(c + r)); } });
            refs.forEach(r => { orangeOf(tplSheet.getStyle(r), true); orangeOf(tplSheet.getStyle(r), false); });
            files['xl/styles.xml'] = new TextEncoder().encode(new XMLSerializer().serializeToString(sdoc));
          }
        }
        const setRes = (sh, ref, val, orange) => {   // « A » / « D » simples ; « NA » (ou case vide d'un critère) sur fond orange
          sh.set(ref, val);
          if (orangeOf) sh.setStyle(ref, orangeOf(tplSheet.getStyle(ref), orange === undefined ? val === 'NA' : orange));
        };
        const n = currentNbAA(), c = currentCourse() || {}, m = adminMetadata || {};
        const codeUE = String(m.codeUE || c.codeUE || '').trim();
        const num = (codeUE.match(/^\d+/) || [codeUE.replace(/[^\w]+/g, '') || 'UE'])[0];
        const map = {v: 'A', n: 'NA', p: 'NA', d: 'D'};   // PP = info interne : NA
        const sorted = students.slice().sort((a, b) => String(a.nom || '').localeCompare(String(b.nom || ''), 'fr', {sensitivity: 'base'}) ||
          String(a.prenom || '').localeCompare(String(b.prenom || ''), 'fr', {sensitivity: 'base'}));
        const out = new JSZip(), used = new Set();
        let filled = 0;
        for (const s of sorted) {
          const nomAff = `${String(s.nom || '').toLocaleUpperCase('fr')} ${s.prenom || ''}`.replace(/\s+/g, ' ').trim();
          const sh = xlSheet(sheetXml);
          sh.set(info.name, nomAff);
          // identité de l'UE reprise du cours (une case vide dans l'application ne remplace rien)
          if (info.ueNum && /^\d+$/.test(num)) sh.set(info.ueNum, parseInt(num, 10));
          const ttl = String(m.intituleUE || c.intituleUE || courseTitle || c.titre || '').trim();
          if (info.ueTitle && ttl) sh.set(info.ueTitle, ttl);
          const tch = String(m.teacher || c.enseignant || '').trim();
          if (info.teacher && tch && !/^[àa] d[ée]finir$/i.test(tch)) sh.set(info.teacher, tch);
          const yr = String(m.academicYear || YEAR || '').trim();
          if (info.year && yr) sh.set(info.year, yr);
          const st = n ? computeAA(s.id, n) : null;
          if (st && st.s1.state !== 'abandon') {
            Object.entries(info.aaRows).forEach(([k, row]) => {
              const i = +k - 1;
              if (i >= n) return;
              // ligne de l'AA : A / NA / D ; critères : « A » (ou D) si acquis ; cases vides sur fond orange si non acquis (l'enseignant précise lequel)
              const doCol = (colL, v) => {
                if (!colL || !map[v]) return;
                setRes(sh, colL + row, map[v]);
                (info.crit[+k] || []).forEach(r => setRes(sh, colL + r, map[v] === 'NA' ? '' : map[v], map[v] === 'NA'));
              };
              doCol(info.c1, st.s1.cells[i]);
              if (st.s2.state === 'open' && !st.s2.fixed[i]) doCol(info.c2, st.s2.cells[i]);
            });
          }
          if (st && info.decRow) {
            if (st.s1.state === 'abandon') { if (info.c2) sh.set(info.c2 + info.decRow, 'Refus'); }
            else {
              if (info.c1 && st.s1.result === 'reussite') sh.set(info.c1 + info.decRow, 'Réussite');
              if (info.c1 && st.s1.result === 'ajourne') sh.set(info.c1 + info.decRow, 'Ajournement');
              if (info.c2 && st.s2.result === 'acquis') sh.set(info.c2 + info.decRow, 'Réussite');
              if (info.c2 && st.s2.result === 'refus') sh.set(info.c2 + info.decRow, 'Refus');
              const tot = st.s2.result === 'acquis' ? st.s2.note : (st.s1.result === 'reussite' ? st.s1.note : null);
              if (info.totCol && tot !== null) sh.set(info.totCol + info.decRow, tot);
            }
            if (st.s1.result !== 'pending' || st.s1.state === 'abandon') filled++;
          }
          const z = new JSZip();
          for (const [nm, data] of Object.entries(files)) z.file(nm, nm === sheetPath ? sh.xml() : data, {createFolders: false});
          const blob = await z.generateAsync({type: 'uint8array', compression: 'DEFLATE'});
          let base = `${nomAff} GE`.replace(/[\\/:*?"<>|]+/g, '-').trim(), nm = base, k = 2;
          while (used.has(nm.toLowerCase())) nm = `${base} (${k++})`;
          used.add(nm.toLowerCase());
          out.file(nm + '.xlsx', blob, {createFolders: false, compression: 'STORE'});
        }
        const zblob = await out.generateAsync({type: 'blob', mimeType: 'application/zip'});
        const zname = `Grilles_${num}_${String(courseTitle || c.titre || 'UE').replace(/[\\/:*?"<>|]+/g, '-').trim()}.zip`;
        saveBlobAs(zblob, zname);
        showGradeNotice(`✔ ${sorted.length} grille(s) créée(s) dans « ${zname} »` + (info.aaRows && Object.keys(info.aaRows).length ? '' : ' — attention : lignes « Acquis d\'apprentissage » non reconnues, seuls les noms sont remplis') + `. Résultats encodés pour ${filled} étudiant(s).`);
      } catch (e) {
        console.error(e);
        showGradeNotice("Impossible de créer les grilles : " + (e && e.message ? e.message : e));
      }
    }

    function paintTabs() {
      const base = "px-4 py-1.5 text-xs font-bold rounded-t border transition ";
      const on = "bg-white text-[#0a3a60] border-slate-300 border-b-white -mb-px";
      const off = "bg-slate-200 text-slate-600 hover:bg-slate-100 border-transparent";
      document.getElementById('tabPointages').className = base + (currentView === 'pointages' ? on : off);
      document.getElementById('tabPoints').className = base + (currentView === 'points' ? on : off);
    }

    // Bascule entre l'onglet des pointages et l'onglet d'encodage des points
    function showView(view) {
      flushGradeSave();
      if (view === 'points' && !ensureCourseSelected()) return;
      currentView = view;
      const pts = view === 'points';
      document.getElementById('viewPointages').classList.toggle('hidden', pts);
      document.getElementById('viewPoints').classList.toggle('hidden', !pts);
      document.querySelectorAll('.pointage-only').forEach(el => el.classList.toggle('hidden', pts));
      document.querySelectorAll('.points-only').forEach(el => el.classList.toggle('hidden', !pts));
      paintTabs();
      renderTable();
    }

    window.addEventListener('beforeunload', flushGradeSave);

