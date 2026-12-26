    // -------------------------------------------------------------
    // DOSSIER PÉDAGOGIQUE : glisser-déposer du PDF -> les AA de l'UE sont lus et enregistrés avec le cours
    // (course.aaLabels = ["Identifier ...", "Décrire ...", ...] ; course.nbAA = nombre d'AA)
    // -------------------------------------------------------------
    const PDFJS_URL = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js";
    const PDFJS_WORKER_URL = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
    let pdfjsLoading = null;

    // pdf.js n'est chargé qu'au premier dépôt : le reste de l'application n'en dépend pas
    function loadPdfJs() {
      if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
      if (pdfjsLoading) return pdfjsLoading;
      pdfjsLoading = new Promise((resolve, reject) => {
        const sc = document.createElement('script');
        sc.src = PDFJS_URL;
        sc.onload = () => {
          try { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL; resolve(window.pdfjsLib); }
          catch (e) { pdfjsLoading = null; reject(e); }
        };
        sc.onerror = () => { pdfjsLoading = null; reject(new Error("Chargement de pdf.js impossible (connexion ?)")); };
        document.head.appendChild(sc);
      });
      return pdfjsLoading;
    }

    // Lit les lignes de texte d'un PDF (pdf.js) en les regroupant par position verticale
    async function pdfToLines(pdf) {
      const lines = [];
      for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const content = await page.getTextContent();
        const rows = [];
        content.items.forEach(it => {
          if (typeof it.str !== 'string' || !it.str.trim()) return;
          const y = it.transform[5], x = it.transform[4];
          let row = rows.find(r => Math.abs(r.y - y) <= 2.5);
          if (!row) { row = {y, parts: []}; rows.push(row); }
          row.parts.push({x, w: it.width || 0, s: it.str});
        });
        rows.sort((a, b) => b.y - a.y);
        rows.forEach(r => {
          r.parts.sort((a, b) => a.x - b.x);
          let txt = '', end = null;
          r.parts.forEach(q => {
            // espace seulement s'il y a un vrai blanc entre deux morceaux de texte
            if (end !== null && q.x - end > 1.2 && !/\s$/.test(txt) && !/^\s/.test(q.s)) txt += ' ';
            txt += q.s; end = q.x + q.w;
          });
          lines.push(txt.replace(/\s+/g, ' ').trim());
        });
      }
      return lines;
    }

    // Repère la rubrique « ACQUIS D'APPRENTISSAGE » d'un dossier pédagogique et en extrait la liste des AA (puces)
    function extractAAFromLines(lines) {
      const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
      const start = lines.findIndex(l => /^\s*3\s*[.)]?\s*acquis\s+d\W?\s*apprentissage/.test(norm(l)));
      if (start < 0) return {items: [], found: false};
      let end = lines.length;
      for (let i = start + 1; i < lines.length; i++) {
        const n = norm(lines[i]);
        if (/^\s*4\s*[.)]?\s*programme/.test(n) || /determination du degre de maitrise/.test(n)) { end = i; break; }
      }
      const section = lines.slice(start + 1, end).filter(l => !/^\s*page\s+\d+\s+sur\s+\d+/i.test(norm(l)) && !/\bpage\s+\d+\s+sur\s+\d+\s*$/i.test(norm(l)));
      const bulletRe = /^[-•‣●▪■◦⁃·–—\-*]\s*/;
      let items = [], cur = null, sawBullet = false;
      section.forEach(l => {
        if (bulletRe.test(l)) { sawBullet = true; cur = l.replace(bulletRe, '').trim(); items.push(cur); items[items.length - 1] = cur; }
        else if (sawBullet && items.length) { items[items.length - 1] += ' ' + l.trim(); }
      });
      if (!sawBullet) {
        // pas de puces : on découpe sur les points-virgules du texte de la rubrique
        const txt = section.join(' ');
        const m = txt.split(/\s*;\s*/).map(x => x.trim()).filter(Boolean);
        if (m.length > 1) items = m.map((x, i) => i === 0 ? x.replace(/^.*?(?:capable|capables)\s*,?\s*/i, '') : x);
      }
      items = items.map(t => t.replace(/\s+/g, ' ').replace(/[\s;,.]+(?:et)?\s*$/i, '').trim())
                   .filter(t => t.length > 3)
                   .map(t => t.replace(/^(?:de|d['’])\s*/i, ''))
                   .map(t => t.charAt(0).toUpperCase() + t.slice(1));
      return {items, found: true};
    }

    function currentCourse() {
      return courses.find(x => x.id === currentCourseId) || null;
    }

    function currentAALabels() {
      const c = currentCourse();
      return c && Array.isArray(c.aaLabels) ? c.aaLabels : [];
    }

    // Lit un PDF déposé (ou choisi) et propose les AA trouvés dans la fenêtre de validation
    async function handleDossierFile(file) {
      if (!file) return;
      if (!isLoggedAdmin()) { showGradeNotice("Seul un administrateur peut modifier les acquis d'apprentissage."); return; }
      if (!ensureCourseSelected()) return;
      if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
        showGradeNotice("Déposez le dossier pédagogique au format PDF.");
        return;
      }
      showGradeNotice(`Lecture de « ${file.name} »…`);
      try {
        const lib = await loadPdfJs();
        const buf = await file.arrayBuffer();
        const pdf = await lib.getDocument({data: new Uint8Array(buf)}).promise;
        const lines = await pdfToLines(pdf);
        const res = extractAAFromLines(lines);
        document.getElementById('gradesNotice').classList.add('hidden');
        openAAModal(res.items, res.found && res.items.length
          ? `${res.items.length} acquis d'apprentissage détecté(s) dans « ${file.name} ». Vérifiez, corrigez si besoin, puis enregistrez.`
          : `Aucun acquis d'apprentissage détecté automatiquement dans « ${file.name} ». Saisissez-les ci-dessous (un par ligne).`);
      } catch (e) {
        console.warn("Lecture du dossier pédagogique impossible :", e);
        showGradeNotice("Lecture du PDF impossible. Vous pouvez saisir les AA à la main (bouton « Modifier les AA »).");
      }
    }

    function openAAModal(items, msg) {
      if (!isLoggedAdmin()) return;
      if (!ensureCourseSelected()) return;
      const list = (items && items.length) ? items : currentAALabels();
      document.getElementById('aaModalText').value = list.join('\n');
      document.getElementById('aaModalMsg').textContent = msg || "Un acquis d'apprentissage par ligne (maximum " + MAX_AA + ").";
      document.getElementById('aaModalError').classList.add('hidden');
      document.getElementById('aaModal').classList.remove('hidden');
    }

    function closeAAModal() {
      document.getElementById('aaModal').classList.add('hidden');
    }

    function saveAAModal() {
      const labels = document.getElementById('aaModalText').value
        .split(/\r?\n/).map(l => l.replace(/^\s*(?:AA\s*\d+\s*[:.)-]|\d+\s*[.)]|[-•*])\s*/i, '').trim()).filter(Boolean);
      const err = document.getElementById('aaModalError');
      if (labels.length < 1 || labels.length > MAX_AA) {
        err.textContent = `Indiquez entre 1 et ${MAX_AA} acquis d'apprentissage.`;
        err.classList.remove('hidden');
        return;
      }
      const c = currentCourse();
      if (!c) { closeAAModal(); return; }
      const n = currentNbAA();
      if (n && n !== labels.length && Object.keys(aaGrades).length > 0 &&
          !confirm(`Ce cours compte actuellement ${n} AA et des résultats sont déjà encodés. Passer à ${labels.length} AA décale/retire des colonnes. Continuer ?`)) return;
      upsertCourse(Object.assign({}, c, {nbAA: labels.length, aaLabels: labels}));
      closeAAModal();
      renderTable();
    }

    // Zone de dépôt : tout l'onglet « Encodage des points »
    function initDossierDrop() {
      const zone = document.getElementById('viewPoints');
      const bar = document.getElementById('dossierDrop');
      if (!zone || !bar) return;
      let depth = 0;
      const hasFiles = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
      const gbar = document.getElementById('gridDrop');
      const on = () => [bar, gbar].forEach(b => b && b.classList.add('ring-4', 'ring-blue-400', 'bg-blue-50'));
      const off = () => { depth = 0; [bar, gbar].forEach(b => b && b.classList.remove('ring-4', 'ring-blue-400', 'bg-blue-50')); };
      zone.addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); depth++; on(); });
      zone.addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
      zone.addEventListener('dragleave', e => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) off(); });
      zone.addEventListener('drop', e => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        off();
        const f0 = e.dataTransfer.files && e.dataTransfer.files[0];
        if (f0 && /\.xlsx$/i.test(f0.name)) handleGridFile(f0); else handleDossierFile(f0);
      });
      document.getElementById('gridFileInput').addEventListener('change', e => {
        handleGridFile(e.target.files && e.target.files[0]);
        e.target.value = '';
      });
      document.getElementById('dossierFileInput').addEventListener('change', e => {
        handleDossierFile(e.target.files && e.target.files[0]);
        e.target.value = '';
      });
    }
    initDossierDrop();

