    // -------------------------------------------------------------
    // ANNÉES SCOLAIRES : accès aux données, passage d'une année à l'autre, création d'une nouvelle année
    // -------------------------------------------------------------
    function yearCollection(name, y) {
      y = y || YEAR;
      return y === LEGACY_YEAR ? db.collection(name) : db.collection(YEARS_COLLECTION).doc(y).collection(name);
    }
    // Collection de l'année affichée ; pour une année archivée : lecture seule (toute écriture est refusée)
    function yc(name) {
      const c = yearCollection(name);
      if (!YEAR_RO) return c;
      const deny = () => Promise.reject(Object.assign(new Error("Année archivée : lecture seule"), {code: 'read-only-year'}));
      return {
        get: () => c.get(),
        onSnapshot: (...a) => c.onSnapshot(...a),
        doc: id => { const d = c.doc(id); return {get: () => d.get(), onSnapshot: (...a) => d.onSnapshot(...a), set: deny, update: deny, delete: deny}; }
      };
    }
    function roBlock() {
      if (!YEAR_RO) return false;
      if (viewAs) { alert(`Mode « voir en tant que ${teacherLabel(sessionUser)} » : lecture seule.\n\nCliquez sur « Reprendre mon identité » (bandeau violet) pour modifier des données.`); return true; }
      alert(`L'année ${YEAR} est archivée : lecture seule.\n\nChoisissez l'année en cours dans la liste 📅 pour modifier des données.`);
      return true;
    }
    function yearList() {
      return [...new Set([LEGACY_YEAR].concat(Object.keys(YEAR_CFG.years || {})))].sort();
    }
    function yearState(y) {
      if (y === YEAR_CFG.active) return 'actif';
      const st = YEAR_CFG.years && YEAR_CFG.years[y] && YEAR_CFG.years[y].status;
      return st === 'prepa' ? 'prepa' : st === 'creation' ? 'creation' : 'archive';
    }
    function yearStateLabel(y) {
      return {actif: 'en cours', prepa: 'en préparation', creation: 'création incomplète', archive: 'archive'}[yearState(y)];
    }
    function nextYearId() {
      const last = Math.max(...yearList().map(y => parseInt(y, 10)));
      return `${last + 1}-${last + 2}`;
    }

    // Au démarrage : quelle année afficher ? Un enseignant voit toujours l'année en cours ; un admin garde son choix.
    async function yearGate(profile) {
      if (!db) return true;
      try {
        const snap = await db.collection(YEARS_COLLECTION).doc('_config').get();
        if (snap.exists) {
          const d = snap.data() || {};
          YEAR_CFG = {active: d.active || LEGACY_YEAR, years: d.years || {}};
        }
      } catch (e) {
        console.warn("Configuration des années illisible (règles Firestore des années non ajoutées ?) :", e);
      }
      const isAdm = profile && profile.role === 'admin';
      let stored = '';
      try { stored = localStorage.getItem(YEAR_KEY) || ''; } catch (e) { /* ignoré */ }
      let target = YEAR_CFG.active;
      if (isAdm && stored && yearList().includes(stored) && yearState(stored) !== 'creation') target = stored;
      if (target !== YEAR) {
        let tried = false;
        try { tried = sessionStorage.getItem('CESNA_YR_RELOAD') === target; sessionStorage.setItem('CESNA_YR_RELOAD', target); } catch (e) { /* ignoré */ }
        if (!tried) {
          try { localStorage.setItem(YEAR_KEY, target); } catch (e) { /* ignoré */ }
          location.reload();
          return false;
        }
      }
      YEAR_RO = ['archive', 'creation'].includes(yearState(YEAR));
      buildYearUI();
      refreshBackupInfo();
      return true;
    }

    // « Activer » et « Vider » : dans le menu Administration (et seulement pour une année en préparation) pour éviter un clic involontaire
    function refreshYearMenu() {
      const on = !!(isLoggedAdmin() && yearState(YEAR) === 'prepa');
      ['yearMenuSep', 'yearActBtn', 'yearWipeBtn'].forEach(id => { const el = document.getElementById(id); if (el) el.classList.toggle('hidden', !on); });
    }
    function buildYearUI() {
      refreshYearMenu();
      const st = yearState(YEAR);
      const badge = document.getElementById('yearBadge');
      if (badge) {
        badge.textContent = `📅 ${YEAR}`;
        const tone = {actif: 'bg-emerald-50 border-emerald-200 text-emerald-800', prepa: 'bg-amber-50 border-amber-300 text-amber-900', creation: 'bg-red-50 border-red-300 text-red-800', archive: 'bg-red-50 border-red-300 text-red-800'}[st];
        badge.className = `px-2 py-1 rounded-full border font-bold ${tone}`;
        badge.classList.toggle('hidden', isLoggedAdmin());   // l'admin a déjà le sélecteur d'année
      }
      const sel = document.getElementById('yearSelect');
      if (sel) {
        sel.classList.toggle('!border-amber-400', st === 'prepa');
        sel.classList.toggle('!border-red-400', st === 'archive' || st === 'creation');
        sel.classList.toggle('!border-emerald-400', st === 'actif');
        sel.innerHTML = yearList().map(y => `<option value="${y}"${y === YEAR ? ' selected' : ''}>${y} (${yearStateLabel(y)})</option>`).join('');
      }
      const ban = document.getElementById('yearBanner');
      if (!ban) return;
      if (st === 'actif') { ban.classList.add('hidden'); return; }
      ban.classList.remove('hidden');
      if (st === 'prepa') {
        ban.className = 'mt-1 text-xs px-2 py-1 rounded font-semibold bg-amber-100 text-amber-900 border border-amber-300';
        ban.innerHTML = `📝 Année ${YEAR} en préparation : visible des administrateurs seulement. <span class="ml-1 font-normal">Activation ou suppression : menu ⚙ Administration (en bas).</span>`;
      } else if (!YEAR_RO && st === 'archive') {
        // un admin a déverrouillé l'archive pour une correction
        ban.className = 'mt-1 text-xs px-2 py-1 rounded font-semibold bg-orange-100 text-orange-900 border border-orange-300';
        ban.innerHTML = `⚠ Mode correction : vous modifiez l'année archivée ${YEAR}. <button onclick="relockArchive()" class="ml-2 px-2 py-0.5 rounded bg-orange-700 text-white font-bold hover:bg-orange-800">Reverrouiller</button> <button onclick="switchYear('${YEAR_CFG.active}')" class="ml-1 px-2 py-0.5 rounded bg-slate-600 text-white font-bold hover:bg-slate-700">Retour à ${YEAR_CFG.active}</button>`;
      } else {
        ban.className = 'mt-1 text-xs px-2 py-1 rounded font-semibold bg-red-100 text-red-800 border border-red-300';
        const unlock = (st === 'archive' && isLoggedAdmin()) ? ` <button onclick="unlockArchive()" class="ml-1 px-2 py-0.5 rounded bg-white text-red-800 border border-red-400 font-bold hover:bg-red-50">🔓 Modifier quand même (admin)</button>` : '';
        ban.innerHTML = `🔒 Année ${YEAR} (${yearStateLabel(YEAR)}) : consultation en lecture seule. <button onclick="switchYear('${YEAR_CFG.active}')" class="ml-2 px-2 py-0.5 rounded bg-red-700 text-white font-bold hover:bg-red-800">Retour à ${YEAR_CFG.active}</button>${unlock}`;
      }
    }

    // Un admin peut corriger une année archivée (les enseignants, eux, sont bloqués par les règles Firebase)
    function unlockArchive() {
      if (!isLoggedAdmin() || yearState(YEAR) !== 'archive') return;
      if (!confirm(`Déverrouiller l'année archivée ${YEAR} pour la corriger ?\n\nLes modifications seront enregistrées dans cette année. Pensez à faire une sauvegarde avant (💾).`)) return;
      YEAR_RO = false;
      buildYearUI();
    }
    function relockArchive() {
      YEAR_RO = true;
      buildYearUI();
    }

    function switchYear(y) {
      if (!y || y === YEAR) return;
      try { localStorage.setItem(YEAR_KEY, y); sessionStorage.removeItem('CESNA_YR_RELOAD'); } catch (e) { /* ignoré */ }
      location.reload();
    }

    function setYearStatus(msg, cls) {
      const el = document.getElementById('newYearStatus');
      if (!el) return;
      el.textContent = msg;
      el.className = 'text-xs mt-2 ' + (cls || 'text-slate-600');
    }

    function openNewYearModal() {
      if (!isLoggedAdmin()) return;
      document.getElementById('newYearInput').value = nextYearId();
      document.getElementById('newYearSource').textContent = YEAR_CFG.active;
      document.getElementById('newYearBtnGo').disabled = false;
      setYearStatus('');
      document.getElementById('newYearModal').classList.remove('hidden');
    }
    function closeNewYearModal() {
      document.getElementById('newYearModal').classList.add('hidden');
    }

    // Contenu d'un registre pour la nouvelle année : tout est copié SAUF étudiants, séances, pointages, points
    function registreForNewYear(p, y) {
      const meta = Object.assign({}, p.adminMetadata || {}, {academicYear: y, dateDebut: '', date110: '', date510: '', dateFin: ''});
      return {courseTitle: p.courseTitle || '', adminMetadata: meta, students: [], sessions: [], attendanceData: {}, abandonedStudents: {}, grades: {}, aaGrades: {}, savedAt: new Date().toISOString()};
    }
    function courseForNewYear(d) {
      return Object.assign({}, d, {localSessions: {}, dateDebut: '', date110: '', date510: '', dateFin: ''});
    }

    async function createNewYear() {
      if (!isLoggedAdmin()) return;
      if (!db) { alert("Firebase est indisponible : impossible de créer une année."); return; }
      const y = document.getElementById('newYearInput').value.trim();
      const m = y.match(/^(20\d{2})-(20\d{2})$/);
      if (!m || parseInt(m[2], 10) !== parseInt(m[1], 10) + 1) { alert("Format attendu : 2027-2028 (deux années qui se suivent)."); return; }
      const src = YEAR_CFG.active;
      const btn = document.getElementById('newYearBtnGo');
      btn.disabled = true;
      try {
        setYearStatus("Vérification…");
        const cfgRef = db.collection(YEARS_COLLECTION).doc('_config');
        const cfgSnap = await cfgRef.get();
        const cfg = cfgSnap.exists ? cfgSnap.data() : {};
        const known = Object.assign({}, cfg.years || {});
        if (y === LEGACY_YEAR || (known[y] && known[y].status !== 'creation')) { alert(`L'année ${y} existe déjà : rien n'est créé.`); btn.disabled = false; setYearStatus(''); return; }
        if (parseInt(m[1], 10) <= Math.max(...[LEGACY_YEAR].concat(Object.keys(known)).map(v => parseInt(v, 10)))) {
          if (!(known[y] && known[y].status === 'creation')) { alert("La nouvelle année doit suivre la dernière année existante."); btn.disabled = false; setYearStatus(''); return; }
        }
        const active = cfg.active || LEGACY_YEAR;
        setYearStatus(`Lecture de l'année ${active}…`);
        const [cs, rs, ls] = await Promise.all([
          yearCollection(COURSES_COLLECTION, active).get(),
          yearCollection(REMOTE_COLLECTION, active).get(),
          yearCollection(LOCAUX_COLLECTION, active).get()
        ]);
        const ops = [];
        let nCourses = 0, nReg = 0, nLoc = 0, nStudents = 0;
        cs.forEach(d => { ops.push([COURSES_COLLECTION, d.id, d.id.startsWith('_') ? d.data() : courseForNewYear(d.data())]); if (!d.id.startsWith('_')) nCourses++; });
        rs.forEach(d => {
          let p;
          try { const x = d.data(); p = typeof x.data === 'string' ? JSON.parse(x.data) : x.data; } catch (e) { return; }
          if (!p) return;
          nStudents += (p.students || []).length;
          const np = registreForNewYear(p, y);
          ops.push([REMOTE_COLLECTION, d.id, {data: JSON.stringify(np), savedAt: np.savedAt, codeUE: (np.adminMetadata && np.adminMetadata.codeUE) || '', courseTitle: np.courseTitle || ''}]);
          nReg++;
        });
        ls.forEach(d => { ops.push([LOCAUX_COLLECTION, d.id, d.data()]); nLoc++; });
        if (!nCourses) { alert(`Aucun cours trouvé dans l'année ${active} : création annulée.`); btn.disabled = false; setYearStatus(''); return; }
        if (!confirm(`Créer l'année ${y} à partir de ${active} ?\n\n• ${nCourses} cours, ${nLoc} locaux et les enseignants : copiés tels quels\n• ${nReg} registres : copiés SANS les ${nStudents} étudiants, séances, pointages ni points\n• Les dates de début/fin des cours et les exceptions de local par séance sont vidées\n\nL'année ${active} n'est PAS modifiée. La nouvelle année reste invisible des enseignants tant que vous ne l'activez pas.`)) {
          btn.disabled = false; setYearStatus(''); return;
        }
        // 1) on note la création en cours, 2) on écrit les copies (uniquement dans la nouvelle année), 3) on marque l'année prête
        await cfgRef.set({active, years: {[y]: {status: 'creation', createdAt: new Date().toISOString(), source: active}}}, {merge: true});
        for (let i = 0; i < ops.length; i += 400) {
          setYearStatus(`Copie… ${Math.min(i + 400, ops.length)} / ${ops.length}`);
          const batch = db.batch();
          ops.slice(i, i + 400).forEach(([col, id, data]) => batch.set(yearCollection(col, y).doc(id), data));
          await batch.commit();
        }
        await cfgRef.set({years: {[y]: {status: 'prepa', createdAt: new Date().toISOString(), source: active}}}, {merge: true});
        YEAR_CFG = {active, years: Object.assign(known, {[y]: {status: 'prepa'}})};
        setYearStatus(`✅ Année ${y} créée : ${nCourses} cours, ${nReg} registres vides, ${nLoc} locaux.`, 'text-emerald-700 font-semibold');
        buildYearUI();
        if (confirm(`L'année ${y} est créée (en préparation).\n\nL'afficher maintenant ?`)) { closeNewYearModal(); switchYear(y); }
      } catch (e) {
        console.warn("Création de l'année impossible :", e);
        setYearStatus(e && e.code === 'permission-denied'
          ? "Refusé par Firestore : ajoutez d'abord les règles « annees » (voir les instructions), puis recommencez. Rien n'a été modifié dans l'année en cours."
          : "Création interrompue : " + (e && e.message ? e.message : e) + ". L'année en cours n'a pas été modifiée ; vous pouvez relancer.", 'text-red-700 font-semibold');
      } finally {
        btn.disabled = false;
      }
    }

    async function activateYear(y) {
      if (!isLoggedAdmin() || !db) return;
      if (yearState(y) !== 'prepa') return;
      if (!confirm(`ACTIVER l'année ${y} ? (vérification 1 sur 3)\n\nTous les enseignants verront alors ${y} (sans étudiants) ; ${YEAR_CFG.active} passera en archive (lecture seule : plus aucun pointage ni point ne pourra y être encodé par les enseignants).`)) return;
      if (!confirm(`VÉRIFICATION 2 sur 3 : cette opération concerne TOUS les utilisateurs.\n\nAvez-vous contrôlé que :\n• les cours, les enseignants attribués et les locaux de ${y} sont corrects ?\n• le calendrier académique et le planning de ${y} sont prêts ?\n• tous les pointages et points de ${YEAR_CFG.active} sont terminés ?\n\nCliquez sur OK uniquement si tout est vérifié.`)) return;
      const typed = prompt(`VÉRIFICATION 3 sur 3 : pour confirmer l'activation, tapez l'année exacte ci-dessous.\n\n${y}`);
      if (typed === null) return;
      if (String(typed).trim() !== y) { alert("L'année saisie ne correspond pas : activation annulée."); return; }
      try {
        await db.collection(YEARS_COLLECTION).doc('_config').set({active: y, years: {[y]: {status: 'actif', activatedAt: new Date().toISOString()}}}, {merge: true});
        try { localStorage.setItem(YEAR_KEY, y); sessionStorage.removeItem('CESNA_YR_RELOAD'); } catch (e) { /* ignoré */ }
        alert(`L'année ${y} est maintenant l'année en cours.`);
        location.reload();
      } catch (e) {
        alert("Activation impossible : " + (e && e.code === 'permission-denied' ? "refusé par les règles Firestore." : (e && e.message) || e));
      }
    }


    // Vider complètement une année EN PRÉPARATION (jamais l'année en cours, l'année d'origine ni une archive) : double confirmation
    const YEAR_SUBCOLLECTIONS = ['registres', 'catalogue_ue', 'locaux', 'calendrier', 'planning', 'horaires'];
    async function wipeYear(y) {
      if (!isLoggedAdmin() || !db) return;
      if (yearState(y) !== 'prepa' || y === LEGACY_YEAR || y === YEAR_CFG.active) { alert("Seule une année « en préparation » peut être vidée (jamais l'année en cours ni une archive)."); return; }
      let counts = {}, students = 0;
      try {
        for (const n of YEAR_SUBCOLLECTIONS) {
          const snap = await yearCollection(n, y).get(); counts[n] = snap.size;
          if (n === 'registres') snap.forEach(d => { try { const x = d.data(), p = typeof x.data === 'string' ? JSON.parse(x.data) : x.data; students += ((p && p.students) || []).length; } catch (e) { /* ignoré */ } });
        }
      } catch (e) { alert("Lecture impossible : " + ((e && e.message) || e)); return; }
      if (!confirm(`VIDER L'ANNÉE ${y} ? (confirmation 1 sur 2)\n\nSera SUPPRIMÉ DÉFINITIVEMENT :\n• ${counts.catalogue_ue} cours\n• ${counts.registres} registres (${students} étudiants, séances, pointages, points)\n• ${counts.locaux} locaux, ${counts.calendrier} calendrier, ${counts.planning} planning\n• l'année ${y} elle-même\n\nL'année en cours (${YEAR_CFG.active}) n'est PAS touchée. Cette action est IRRÉVERSIBLE.`)) return;
      const typed = prompt(`Confirmation 2 sur 2 : pour supprimer définitivement TOUTES les données de ${y}, tapez :\n\nVIDER ${y}`);
      if (typed === null) return;
      if (String(typed).trim() !== 'VIDER ' + y) { alert("Texte incorrect : rien n'a été supprimé."); return; }
      try {
        for (const n of YEAR_SUBCOLLECTIONS) {
          const snap = await yearCollection(n, y).get();
          const docs = []; snap.forEach(d => docs.push(d.ref));
          for (let i = 0; i < docs.length; i += 400) {
            const b = db.batch(); docs.slice(i, i + 400).forEach(r => b.delete(r)); await b.commit();
          }
        }
        const cfgRef = db.collection(YEARS_COLLECTION).doc('_config');
        const cfg = (await cfgRef.get()).data() || {};
        const yrs = Object.assign({}, cfg.years || {}); delete yrs[y];
        await cfgRef.set(Object.assign({}, cfg, {years: yrs}));
        try { await db.collection(YEARS_COLLECTION).doc(y).delete(); } catch (e) { /* fiche absente */ }
        try {
          Object.keys(localStorage).filter(k => k.endsWith('__' + y)).forEach(k => localStorage.removeItem(k));
          localStorage.setItem(YEAR_KEY, YEAR_CFG.active); sessionStorage.removeItem('CESNA_YR_RELOAD');
        } catch (e) { /* ignoré */ }
        alert(`L'année ${y} a été vidée et supprimée. Retour à ${YEAR_CFG.active}.`);
        location.reload();
      } catch (e) {
        alert("Suppression interrompue : " + (e && e.code === 'permission-denied' ? "refusé par les règles Firestore." : (e && e.message) || e) + "\n\nVérifiez l'état de l'année avant de recommencer.");
      }
    }

    // Parcours scolaire : données des autres années (lecture seule)
    async function fetchYearData(y, force) {
      ficheCache.years = ficheCache.years || {};
      const c = ficheCache.years[y];
      if (!force && c && Date.now() - c.at < 60000) return c;
      const out = {payloads: {}, courses: [], at: Date.now(), ok: false};
      if (db) {
        try {
          const [rs, cs] = await Promise.all([yearCollection(REMOTE_COLLECTION, y).get(), yearCollection(COURSES_COLLECTION, y).get()]);
          rs.forEach(d => { try { const x = d.data(); out.payloads[d.id] = typeof x.data === 'string' ? JSON.parse(x.data) : x.data; } catch (e) { /* ignoré */ } });
          cs.forEach(d => { if (!d.id.startsWith('_')) out.courses.push(Object.assign({}, DEFAULT_COURSE_FIELDS, d.data(), {id: d.id})); });
          out.ok = true;
        } catch (e) { console.warn("Lecture de l'année " + y + " impossible :", e); }
      }
      ficheCache.years[y] = out;
      return out;
    }
    function withMetaOf(p, fn) {
      const bak = adminMetadata;
      adminMetadata = Object.assign(blankAdminMetadata(), p.adminMetadata || {});
      try { return fn(); } finally { adminMetadata = bak; }
    }

    // -------------------------------------------------------------
    // SAUVEGARDE COMPLÈTE (admin) : télécharge toutes les données dans un fichier .json ; restauration prudente
    //  - la restauration n'efface jamais rien : elle ajoute les documents absents (ou, au choix, remplace ceux qui existent)
    // -------------------------------------------------------------
    const BACKUP_FORMAT = "cesna-backup-v1";
    const BACKUP_LAST_KEY = "CESNA_LAST_BACKUP";
    const BACKUP_ROOTS = ["annuaire", "enseignants", "catalogue_ue", "cours", "meta", "locaux", "registres", "planning", "horaires", "calendrier", "annees"];
    const BACKUP_PLAN = ["planning", "horaires", "calendrier"];   // absents des sauvegardes faites avant cette version
    let backupLoaded = null;   // fichier chargé pour la restauration

    function colRefAt(path) {
      const parts = path.split('/');
      let r = db.collection(parts[0]);
      for (let i = 1; i < parts.length; i += 2) r = r.doc(parts[i]).collection(parts[i + 1]);
      return r;
    }
    function bkSer(v) {
      if (v && typeof v === 'object') {
        if (typeof v.toDate === 'function') return {__ts: v.toDate().toISOString()};
        if (Array.isArray(v)) return v.map(bkSer);
        const o = {};
        Object.keys(v).forEach(k => { o[k] = bkSer(v[k]); });
        return o;
      }
      return v;
    }
    function bkDeser(v) {
      if (v && typeof v === 'object') {
        if (Array.isArray(v)) return v.map(bkDeser);
        if (Object.keys(v).length === 1 && typeof v.__ts === 'string') {
          try { return firebase.firestore.Timestamp.fromDate(new Date(v.__ts)); } catch (e) { return v.__ts; }
        }
        const o = {};
        Object.keys(v).forEach(k => { o[k] = bkDeser(v[k]); });
        return o;
      }
      return v;
    }
    function bkSay(msg, cls) {
      const el = document.getElementById('backupStatus');
      if (!el) return;
      el.textContent = msg;
      el.className = 'text-xs ' + (cls || 'text-slate-600');
    }

    // Lit toutes les collections (racine + années) : { "registres": {id: données}, "annees/2027-2028/registres": {...}, ... }
    //  - lecture sur le serveur uniquement : hors ligne, on s'arrête au lieu de produire un fichier vide ou partiel
    //  - refused : collections refusées par les règles Firestore (planning, horaires, calendrier) : signalées, jamais passées sous silence
    async function readAllCollections() {
      const paths = BACKUP_ROOTS.slice();
      const cs = await db.collection(YEARS_COLLECTION).doc('_config').get({source: 'server'});
      const ys = cs.exists ? Object.keys((cs.data() || {}).years || {}) : [];
      ys.forEach(y => YEAR_SUBCOLLECTIONS.forEach(n => paths.push(`${YEARS_COLLECTION}/${y}/${n}`)));
      const out = {}, refused = [];
      let n = 0;
      for (const path of paths) {
        try {
          const snap = await colRefAt(path).get({source: 'server'});
          const docs = {};
          snap.forEach(d => { docs[d.id] = bkSer(d.data()); n++; });
          if (Object.keys(docs).length) out[path] = docs;
        } catch (e) {
          console.warn("Sauvegarde : lecture impossible de " + path, e);
          if (!e || e.code !== 'permission-denied') throw e;
          if (path === 'cours' || path === 'meta') continue;   // anciennes collections, absentes des règles
          if (!BACKUP_PLAN.includes(path.split('/').pop())) throw e;
          refused.push(path);
        }
      }
      return {collections: out, total: n, refused};
    }
    function bkErr(e) {
      const c = e && e.code;
      return c === 'permission-denied' ? "accès refusé par les règles Firestore." : c === 'unavailable' ? "pas de connexion à Firebase. Vérifiez internet puis recommencez." : (e && e.message) || e;
    }
    // Deux documents identiques ? (pour un registre, l'heure d'enregistrement ne compte pas)
    function bkIsReg(path) { return path.split('/').pop() === REMOTE_COLLECTION; }
    function bkSame(path, a, b) {
      if (JSON.stringify(a) === JSON.stringify(b)) return true;
      if (!bkIsReg(path)) return false;
      const core = x => { const p = typeof x.data === 'string' ? JSON.parse(x.data) : Object.assign({}, x.data); delete p.savedAt; return JSON.stringify([p, x.codeUE, x.courseTitle]); };
      try { return core(a) === core(b); } catch (e) { return false; }
    }
    // Registre qui en remplace un autre : daté de maintenant, sinon un poste gardant une copie plus récente la renverrait et annulerait la restauration
    function bkStampReg(x, at) {
      try {
        const str = typeof x.data === 'string', p = str ? JSON.parse(x.data) : Object.assign({}, x.data);
        p.savedAt = at;
        return Object.assign({}, x, {data: str ? JSON.stringify(p) : p, savedAt: at});
      } catch (e) { return x; }
    }

    function refreshBackupInfo() {
      let last = '';
      try { last = localStorage.getItem(BACKUP_LAST_KEY) || ''; } catch (e) { /* ignoré */ }
      const el = document.getElementById('backupLast');
      if (el) el.textContent = last ? new Date(last).toLocaleString('fr-BE') : 'jamais depuis ce navigateur';
      const btn = document.getElementById('backupBtn');
      if (btn) {
        const old = !last || (Date.now() - new Date(last).getTime()) > 7 * 86400000;
        btn.classList.toggle('text-amber-600', old);
        btn.classList.toggle('text-slate-600', !old);
        const dot = document.getElementById('backupDot');
        if (dot) { dot.classList.toggle('hidden', !old); dot.classList.toggle('inline-block', old); }
        btn.title = old ? "Aucune sauvegarde depuis plus de 7 jours" : "Sauvegarde récente";
      }
    }

    function openBackupModal() {
      if (!isLoggedAdmin()) return;
      backupLoaded = null;
      document.getElementById('backupRestoreBox').classList.add('hidden');
      document.getElementById('backupFile').value = '';
      bkSay('');
      refreshBackupInfo();
      document.getElementById('backupModal').classList.remove('hidden');
    }
    function closeBackupModal() {
      document.getElementById('backupModal').classList.add('hidden');
    }

    function downloadJson(obj, name) {
      const blob = new Blob([JSON.stringify(obj)], {type: 'application/json'});
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }
    function backupFileName(prefix) {
      const d = new Date(), z = n => String(n).padStart(2, '0');
      return `${prefix || 'CESNA_sauvegarde'}_${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}h${z(d.getMinutes())}.json`;
    }

    async function makeBackup(prefix) {
      const {collections, total, refused} = await readAllCollections();
      const file = {format: BACKUP_FORMAT, createdAt: new Date().toISOString(), year: YEAR, total, roots: BACKUP_ROOTS, refused, collections};
      downloadJson(file, backupFileName((prefix || 'CESNA_sauvegarde') + (refused.length ? '_INCOMPLETE' : '')));
      return {total, refused};
    }

    async function doBackup() {
      if (!isLoggedAdmin()) return;
      if (!db) { alert("Firebase est indisponible : sauvegarde impossible."); return; }
      const btn = document.getElementById('backupGo');
      btn.disabled = true;
      bkSay("Lecture de toutes les données…");
      try {
        const {total, refused} = await makeBackup();
        if (refused.length) {   // la date de dernière sauvegarde n'est pas mise à jour : le rappel reste affiché
          bkSay(`⚠ Sauvegarde INCOMPLÈTE téléchargée (${total} documents). Firestore a refusé la lecture de : ${refused.join(', ')}. Publiez les règles Firestore à jour, puis recommencez.`, 'text-red-700 font-semibold');
          return;
        }
        try { localStorage.setItem(BACKUP_LAST_KEY, new Date().toISOString()); } catch (e) { /* ignoré */ }
        refreshBackupInfo();
        bkSay(`✅ Sauvegarde téléchargée (${total} documents). Rangez le fichier dans un endroit sûr (OneDrive du CESNA).`, 'text-emerald-700 font-semibold');
      } catch (e) {
        console.warn("Sauvegarde impossible :", e);
        bkSay("Sauvegarde impossible : " + bkErr(e), 'text-red-700 font-semibold');
      } finally { btn.disabled = false; }
    }

    // --- Restauration : chargement du fichier + aperçu ---
    function onBackupFile(input) {
      const f = input.files && input.files[0];
      backupLoaded = null;
      document.getElementById('backupRestoreBox').classList.add('hidden');
      if (!f) return;
      const rd = new FileReader();
      rd.onload = async () => {
        try {
          const j = JSON.parse(rd.result);
          if (!j || j.format !== BACKUP_FORMAT || !j.collections) throw new Error("Ce fichier n'est pas une sauvegarde CESNA.");
          bkSay("Comparaison avec les données actuelles…");
          const cur = (await readAllCollections()).collections;
          const rows = [];
          let missing = 0, differ = 0, same = 0;
          Object.keys(j.collections).forEach(path => {
            const docs = j.collections[path], now = cur[path] || {};
            let m = 0, d = 0, s = 0;
            Object.keys(docs).forEach(id => {
              if (!(id in now)) m++;
              else if (!bkSame(path, now[id], docs[id])) d++;
              else s++;
            });
            missing += m; differ += d; same += s;
            rows.push(`<tr class="border-b border-slate-200"><td class="px-2 py-1 font-mono">${escapeHtml(path)}</td><td class="px-2 py-1 text-right">${m}</td><td class="px-2 py-1 text-right">${d}</td><td class="px-2 py-1 text-right text-slate-400">${s}</td></tr>`);
          });
          backupLoaded = {file: j, missing, differ};
          const lacks = !Array.isArray(j.roots) ? BACKUP_PLAN : (j.refused || []);
          const warn = lacks.length ? `<div class="mb-1 text-amber-700 font-semibold">⚠ Ce fichier ne contient pas : ${escapeHtml(lacks.join(', '))}. Ces données ne seront pas restaurées.</div>` : '';
          document.getElementById('backupPreview').innerHTML = `<div class="mb-1">Sauvegarde du <strong>${new Date(j.createdAt).toLocaleString('fr-BE')}</strong> · ${j.total} documents</div>${warn}
            <table class="w-full text-[11px] border border-slate-200"><thead class="bg-slate-100"><tr><th class="px-2 py-1 text-left">Collection</th><th class="px-2 py-1 text-right">Absents</th><th class="px-2 py-1 text-right">Différents</th><th class="px-2 py-1 text-right">Identiques</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
          document.getElementById('backupRestoreBox').classList.remove('hidden');
          bkSay('');
        } catch (e) {
          bkSay(e && e.code ? "Comparaison impossible : " + bkErr(e) : "Fichier illisible : " + (e && e.message ? e.message : e), 'text-red-700 font-semibold');
        }
      };
      rd.readAsText(f);
    }

    async function doRestore() {
      if (!isLoggedAdmin() || !backupLoaded || !db) return;
      const replace = document.getElementById('backupModeReplace').checked;
      const {file, missing, differ} = backupLoaded;
      const nbToWrite = replace ? missing + differ : missing;
      if (!nbToWrite) { bkSay("Rien à restaurer : toutes les données du fichier sont déjà présentes."); return; }
      const msg = replace
        ? `Restaurer ${missing} document(s) absent(s) ET REMPLACER ${differ} document(s) existant(s) par la version de la sauvegarde ?\n\nAttention : les modifications faites depuis cette sauvegarde seront perdues pour ces documents. Une sauvegarde de l'état actuel est téléchargée d'abord.`
        : `Ajouter ${missing} document(s) absent(s) ? Aucun document existant ne sera modifié ni supprimé.`;
      if (!confirm(msg)) return;
      const btn = document.getElementById('backupRestoreGo');
      btn.disabled = true;
      let done = 0;
      try {
        const live = await readAllCollections(), cur = live.collections;
        const blocked = live.refused.filter(p => file.collections[p]);
        if (blocked.length) throw new Error(`Firestore refuse l'accès à ${blocked.join(', ')}. Publiez les règles à jour, puis recommencez. Rien n'a été modifié.`);
        if (replace) { bkSay("Sauvegarde de l'état actuel…"); await makeBackup('CESNA_avant_restauration'); }
        const ops = [], at = new Date().toISOString();
        Object.keys(file.collections).forEach(path => {
          const now = cur[path] || {};
          Object.keys(file.collections[path]).forEach(id => {
            const absent = !(id in now);
            const data = file.collections[path][id];
            const diff = !absent && !bkSame(path, now[id], data);
            if (absent || (replace && diff)) ops.push([path, id, diff && bkIsReg(path) ? bkStampReg(data, at) : data]);
          });
        });
        // lots limités en nombre ET en taille (Firestore refuse un envoi de plus de 10 Mo)
        let batch = db.batch(), count = 0, size = 0;
        for (const [path, id, data] of ops) {
          const len = new Blob([JSON.stringify(data)]).size;
          if (count && (count >= 400 || size + len > 6000000)) { await batch.commit(); bkSay(`Restauration… ${done} / ${ops.length}`); batch = db.batch(); count = 0; size = 0; }
          batch.set(colRefAt(path).doc(id), bkDeser(data));
          count++; size += len; done++;
        }
        if (count) await batch.commit();
        bkSay(`✅ ${ops.length} document(s) restauré(s).`, 'text-emerald-700 font-semibold');
        backupLoaded = null;
        document.getElementById('backupRestoreBox').classList.add('hidden');
        alert(`${ops.length} document(s) restauré(s). La page va se recharger pour afficher les données.`);
        location.reload();
        ficheCache = {at: 0, payloads: null, online: false};
      } catch (e) {
        console.warn("Restauration impossible :", e);
        bkSay("Restauration interrompue : " + bkErr(e) + (done ? " Une partie a pu être écrite : rechargez le fichier et relancez, seuls les documents manquants ou différents seront repris." : ''), 'text-red-700 font-semibold');
      } finally { btn.disabled = false; }
    }

