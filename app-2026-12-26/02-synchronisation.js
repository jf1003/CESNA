    // -------------------------------------------------------------
    // FIREBASE / FIRESTORE : un document par UE dans la collection "registres"
    // -------------------------------------------------------------
    const firebaseConfig = {
      apiKey: "AIzaSyB4vOtLTopCxefpH-duBHk_jfXwZvvsVnI",
      authDomain: "cesna-presences.firebaseapp.com",
      projectId: "cesna-presences",
      storageBucket: "cesna-presences.firebasestorage.app",
      messagingSenderId: "162301242616",
      appId: "1:162301242616:web:03b52bafb3ac7deedc9f0d"
    };
    const REMOTE_COLLECTION = "registres";
    let db = null;
    let fbAuth = null;
    try {
      firebase.initializeApp(firebaseConfig);
      db = firebase.firestore();
      fbAuth = firebase.auth();
      fbAuth.languageCode = 'fr';   // mails et pages de choix du mot de passe en français
    } catch (e) {
      console.warn("Firebase indisponible, mode local uniquement :", e);
    }
    let remoteUnsub = null;
    let remoteCourseId = null;
    let remoteSaveTimer = null;

    function setSyncStatus(state, code) {
      const badge = document.getElementById('saveStatusBadge');
      if (!badge) return;
      if (state === 'saving') {
        badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-500 animate-ping"></span> Synchronisation...`;
        badge.className = "inline-flex items-center gap-1 text-amber-700 font-medium";
        badge.title = "";
      } else if (state === 'ok') {
        badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-500"></span> Synchronisé (en ligne)`;
        badge.className = "inline-flex items-center gap-1 text-emerald-700 font-medium";
        badge.title = "";
      } else {
        const denied = code === 'permission-denied';
        badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-rose-500"></span> ${denied ? "Accès refusé (règles Firestore)" : "Hors ligne : sauvegardé localement"}`;
        badge.className = "inline-flex items-center gap-1 text-rose-700 font-medium";
        badge.title = code || "";
      }
    }

    function buildPayload() {
      return {
        courseTitle,
        adminMetadata,
        students,
        sessions,
        attendanceData,
        abandonedStudents,
        grades,
        aaGrades,
        cdeValidation,
        studentNotes,
        session2Date,
        savedAt: new Date().toISOString()
      };
    }

    // -------------------------------------------------------------
    // ENREGISTREMENT EN LIGNE SANS ÉCRASEMENT
    //  Avant d'écrire, on relit la version en ligne (transaction) et on réunit trois versions :
    //   base   = dernière version en ligne connue de ce poste avant ses modifications
    //   local  = le registre de ce poste          remote = le registre actuellement en ligne
    //  Ce qui n'a changé que d'un côté est gardé tel quel ; si la même donnée a changé des deux côtés, une règle tranche et un avis le signale.
    //  Tant que l'envoi n'est pas confirmé, la base reste aussi dans localStorage : le retour de hors ligne se fait donc sans perte.
    // -------------------------------------------------------------
    const BASE_PREFIX = "CESNA_BASE_V1_";
    const BASE_REPLACE = "replace";          // ouverture d'un fichier .cesna : le contenu local remplace la version en ligne
    const unsent = {};                       // { UE: {base, payload (JSON), seq, busy, retry} } : modifications pas encore confirmées en ligne
    let online = {id: null, p: undefined};   // dernière version en ligne connue de l'UE ouverte (undefined : inconnue, null : pas de document)
    let renderWaiting = false;

    function baseKeyFor(courseId) { return BASE_PREFIX + courseId + YEAR_SUFFIX; }
    function hasStoredBase(localKey) {       // localKey : clé de la copie locale d'un registre
      try { return localStorage.getItem(BASE_PREFIX + localKey.slice(STORAGE_PREFIX.length)) !== null; } catch (e) { return true; }
    }
    function storeBase(courseId) {
      try { localStorage.setItem(baseKeyFor(courseId), JSON.stringify(unsent[courseId].base)); } catch (e) { console.warn("Base de comparaison non conservée :", e); }
    }
    function dropUnsent(courseId) {
      delete unsent[courseId];
      try { localStorage.removeItem(baseKeyFor(courseId)); } catch (e) { /* ignoré */ }
    }
    function cloneData(v) { return JSON.parse(JSON.stringify(v)); }
    function canon(v) {                      // comparaison indépendante de l'ordre des clés
      if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
      if (v && typeof v === 'object') return '{' + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
      return v === undefined ? 'null' : JSON.stringify(v);
    }
    function samePayload(a, b) { return canon(Object.assign({}, a, {savedAt: ''})) === canon(Object.assign({}, b, {savedAt: ''})); }

    function markUnsent(courseId, payload) {
      if (!db) return;
      let u = unsent[courseId];
      if (!u) {
        u = unsent[courseId] = {base: online.id === courseId && online.p !== undefined ? online.p : {}, seq: 0};
        storeBase(courseId);
      }
      u.payload = JSON.stringify(payload);
      u.seq++;
      u.retry = true;
    }
    // À l'ouverture d'une UE : retrouve les modifications jamais envoyées (page fermée hors ligne)
    function restoreUnsent(courseId, raw) {
      if (!db) return;
      if (unsent[courseId]) return;
      let base = null;
      try { base = localStorage.getItem(baseKeyFor(courseId)); } catch (e) { /* ignoré */ }
      if (base !== null) {
        try { unsent[courseId] = {base: JSON.parse(base), payload: raw, seq: 1, retry: true}; return; } catch (e) { /* illisible : comme une copie sans base */ }
      }
      if (lastSavedAt && readSyncedMarks()[storageKeyFor(courseId)] === lastSavedAt) online = {id: courseId, p: JSON.parse(raw)};
    }
    function replaceOnline(courseId) {
      if (!db) return;
      unsent[courseId] = {base: BASE_REPLACE, payload: JSON.stringify(buildPayload()), seq: 1, retry: true};
      storeBase(courseId);
    }
    // Copie locale d'une version qui vient d'être écrite en ligne par une autre fonction (ne remplace jamais un travail non envoyé)
    function storeOnlineCopy(courseId, payload) {
      if (unsent[courseId] || hasStoredBase(storageKeyFor(courseId))) return;
      localStorage.setItem(storageKeyFor(courseId), JSON.stringify(payload));
      markLocalSynced(courseId, payload.savedAt);
    }

    // Réunit les trois versions ; notes : liste (facultative) des points à signaler
    function mergeRegistre(base, local, remote, notes) {
      if (base === BASE_REPLACE) return cloneData(local);
      notes = notes || [];
      const known = !!(base && Object.keys(base).length);
      const B = cloneData(base || {}), L = cloneData(local), R = cloneData(remote);
      const LISTS = ['students', 'sessions'], MAPS = ['attendanceData', 'abandonedStudents', 'grades', 'aaGrades', 'studentNotes'];
      [B, L, R].forEach(p => { LISTS.forEach(k => { p[k] = Array.isArray(p[k]) ? p[k] : []; }); MAPS.concat('adminMetadata').forEach(k => { p[k] = p[k] || {}; }); });
      const eq = (a, b) => canon(a) === canon(b);
      const byId = (list, id) => list.find(x => x.id === id);
      const stName = id => { const s = byId(L.students, id) || byId(R.students, id) || byId(B.students, id); return s ? `${String(s.nom || '').toUpperCase()} ${s.prenom || ''}`.trim() : 'étudiant retiré'; };
      const allSessions = () => L.sessions.concat(R.sessions, B.sessions);
      const attLabel = key => { const se = allSessions().find(x => key.endsWith('_' + x.id)); return `${stName(se ? key.slice(0, -String(se.id).length - 1) : key)}, séance du ${se ? se.date : '?'}`; };
      const show = v => v === undefined || v === null || v === '' ? 'vide' : typeof v === 'object' ? (v.status || JSON.stringify(v)) : String(v);
      const kept = (label, win, lose) => notes.push(`${label} : « ${show(win)} » retenu, « ${show(lose)} » écarté`);

      // Étudiant ou séance supprimé d'un côté alors que l'autre y encodait : il est conservé, avec ses données
      const linked = (list, id) => (map, key) => map === 'attendanceData' ? (list === 'sessions' ? key.endsWith('_' + id) : key.startsWith(id + '_')) : list === 'students' && key === id;
      const gone = [], restored = {};
      [[L, R], [R, L]].forEach(([X, Y]) => LISTS.forEach(list => B[list].forEach(item => {
        if (byId(X[list], item.id) || !byId(Y[list], item.id)) return;
        const is = linked(list, item.id);
        const touched = !eq(byId(Y[list], item.id), item) || MAPS.some(m => Object.keys(Object.assign({}, B[m], Y[m])).some(k => is(m, k) && !eq(B[m][k], Y[m][k])));
        if (!touched) { gone.push(is); return; }
        X[list].push(cloneData(item));
        restored[list] = true;
        MAPS.forEach(m => Object.keys(B[m]).forEach(k => { if (is(m, k) && X[m][k] === undefined) X[m][k] = cloneData(B[m][k]); }));
        notes.push(list === 'sessions' ? `Séance du ${item.date} : supprimée d'un côté, modifiée de l'autre. Elle est conservée` : `${stName(item.id)} : supprimé d'un côté, modifié de l'autre. L'étudiant est conservé`);
      })));

      // Une valeur : changée d'un seul côté → ce côté ; des deux côtés → rule choisit
      const one = (b, l, r, label, rule) => {
        if (eq(l, r)) return r;
        if (eq(l, b)) return r;
        if (eq(r, b)) return l;
        const win = rule ? rule(l, r) : l;
        if (label) kept(label(), win, win === l ? r : l);
        return win;
      };
      const present = (l, r) => l === undefined || l === null || l === '' ? r : l;   // effacé d'un côté, modifié de l'autre : la valeur est gardée
      const keysOf = (...o) => [...new Set([].concat(...o.map(x => Object.keys(x || {}))))];
      const fields = (b, l, r, label, rule) => {
        const out = {};
        keysOf(l, r).forEach(k => { const v = one((b || {})[k], (l || {})[k], (r || {})[k], label && (() => label(k)), rule); if (v !== undefined) out[k] = v; });
        return out;
      };
      const out = Object.assign({}, R);

      // Validation par le conseil des études posée par quelqu'un d'autre : les points validés ne changent plus
      const locked = known && !!R.cdeValidation && !B.cdeValidation;
      const ptsLabel = {p1: 'points session 1', c1: 'commentaire session 1', p2: 'points session 2', c2: 'commentaire session 2', n1: 'note session 1', n2: 'note session 2'};
      const points = (map, label) => {
        const res = {};
        keysOf(L[map], R[map]).forEach(id => {
          const b = B[map][id] || {}, l = L[map][id] || {}, r = R[map][id] || {}, rec = {};
          keysOf(l, r).forEach(k => {
            const lab = i => () => `${stName(id)}, ${i === undefined ? (ptsLabel[k] || k) : `AA ${i + 1} session ${k.slice(1)}`}`;
            const pick = (x, y, z, la) => {
              if (!locked) return one(x, y, z, la, present);
              if (!eq(y, x) && !eq(y, z)) notes.push(`${la()} : votre encodage « ${show(y)} » n'est pas enregistré, le conseil des études avait déjà validé les points`);
              return z;
            };
            if (Array.isArray(l[k]) || Array.isArray(r[k])) {
              const x = b[k] || [], y = l[k] || [], z = r[k] || [];
              const arr = Array.from({length: Math.max(y.length, z.length)}, (_, i) => { const v = pick(x[i], y[i], z[i], lab(i)); return v === undefined ? null : v; });
              if (arr.some(Boolean)) rec[k] = arr;
            } else { const v = pick(b[k], l[k], r[k], lab()); if (v !== undefined) rec[k] = v; }
          });
          if (Object.keys(rec).length) res[id] = rec;
        });
        return res;
      };
      out.aaGrades = points('aaGrades');
      out.grades = points('grades');
      out.cdeValidation = one(B.cdeValidation || null, L.cdeValidation || null, R.cdeValidation || null);
      out.session2Date = locked ? (R.session2Date || '') : one(B.session2Date || '', L.session2Date || '', R.session2Date || '', () => 'Date de la 2ᵉ session', present);
      if (known && L.cdeValidation && !B.cdeValidation && !R.cdeValidation && (!eq(out.aaGrades, L.aaGrades) || !eq(out.grades, L.grades)))
        notes.push("Des points ont été modifiés par une autre personne pendant votre validation : contrôlez-les, puis téléchargez à nouveau l'« Affichage des points »");

      // Pointages : un statut réservé à l'administration l'emporte ; sinon le plus récent
      const when = x => (x && (x.at || x.validatedAt)) || '';
      out.attendanceData = fields(B.attendanceData, L.attendanceData, R.attendanceData, attLabel, (l, r) => {
        if (!l || !r) return l || r;
        const al = isAdminStatus(l.status), ar = isAdminStatus(r.status);
        if (al !== ar) return al ? l : r;
        return when(r) > when(l) ? r : l;
      });
      // même statut encodé des deux côtés : rien à signaler
      for (let i = notes.length - 1; i >= 0; i--) { const m = notes[i].match(/ : « (.*) » retenu, « (.*) » écarté$/); if (m && m[1] === m[2]) notes.splice(i, 1); }
      out.abandonedStudents = fields(B.abandonedStudents, L.abandonedStudents, R.abandonedStudents);
      out.studentNotes = fields(B.studentNotes, L.studentNotes, R.studentNotes, id => `Remarque pour ${stName(id)}`, present);
      const metaLabel = known ? k => `Données du cours (${k})` : null;
      const pickMeta = known ? null : (l, r) => present(r, l);   // sans base connue, la version en ligne fait foi pour les données du cours
      out.adminMetadata = fields(B.adminMetadata, L.adminMetadata, R.adminMetadata, metaLabel, pickMeta);
      out.courseTitle = one(B.courseTitle || '', L.courseTitle || '', R.courseTitle || '', known ? () => 'Intitulé du cours' : null, pickMeta);

      LISTS.forEach(list => {
        const ids = p => p[list].map(x => x.id);
        const common = ids(B).filter(id => byId(L[list], id));
        const lead = known && !eq(ids(L).filter(id => common.includes(id)), common) ? L : R, other = lead === L ? R : L;
        const res = [];
        let added = !!restored[list];
        ids(lead).concat(ids(other).filter(id => !byId(lead[list], id))).forEach(id => {
          const b = byId(B[list], id), l = byId(L[list], id), r = byId(R[list], id);
          if (b && (!l || !r)) return;                       // supprimé d'un côté, intact de l'autre
          if (!byId(lead[list], id)) added = true;
          res.push(l && r ? fields(b || {}, l, r, k => `${list === 'sessions' ? 'Séance du ' + (r.date || '?') : stName(id)} (${k})`) : (l || r));
        });
        if (added && list === 'sessions') res.sort((x, y) => sessionSortKey(x) - sessionSortKey(y));
        if (added && list === 'students') res.sort((x, y) => String(x.nom || '').localeCompare(String(y.nom || ''), 'fr', {sensitivity: 'base'}) || String(x.prenom || '').localeCompare(String(y.prenom || ''), 'fr', {sensitivity: 'base'}));
        out[list] = res;
      });
      gone.forEach(is => MAPS.forEach(m => Object.keys(out[m]).forEach(k => { if (is(m, k)) delete out[m][k]; })));
      return out;
    }

    function showMergeNotice(notes) {
      const ul = document.getElementById('mergeNoticeList');
      if (!ul || !notes.length) return;
      const have = new Set([...ul.children].map(li => li.textContent));
      notes.forEach(n => { if (!have.has(n)) { have.add(n); const li = document.createElement('li'); li.textContent = n; ul.appendChild(li); } });
      document.getElementById('mergeNotice').classList.remove('hidden');
    }
    function closeMergeNotice() {
      document.getElementById('mergeNoticeList').textContent = '';
      document.getElementById('mergeNotice').classList.add('hidden');
    }

    // Place un registre reçu dans la page ; l'affichage attend la fin de la frappe si un champ des points est en cours d'édition
    function applyRegistre(p) {
      p = cloneData(p);
      courseTitle = p.courseTitle || "";
      adminMetadata = Object.assign(blankAdminMetadata(), p.adminMetadata || {});
      students = p.students || [];
      sessions = p.sessions || [];
      attendanceData = p.attendanceData || {};
      abandonedStudents = p.abandonedStudents || {};
      grades = p.grades || {};
      aaGrades = p.aaGrades || {};
      cdeValidation = p.cdeValidation || null;
      studentNotes = p.studentNotes || {};
      session2Date = p.session2Date || '';
      applyCurrentCourseToMetadata();
      const a = document.activeElement, title = document.getElementById('courseTitleInput');
      if (a !== title) title.value = courseTitle;
      const panel = document.getElementById('courseDataPanel');
      if (!panel || !panel.contains(a)) syncMetadataInputs();
      const typing = a && a.matches && a.matches('#viewPoints input, #viewPoints textarea');
      if (!typing) { renderTable(); return; }
      if (renderWaiting) return;
      renderWaiting = true;
      a.addEventListener('blur', () => setTimeout(() => { renderWaiting = false; renderTable(); }, 150), {once: true});
    }

    function parseRemote(snap) {
      const x = snap.data();
      return typeof x.data === 'string' ? JSON.parse(x.data) : x.data;
    }
    function storeLocalJson(courseId, json) {
      try { localStorage.setItem(storageKeyFor(courseId), json); } catch (e) { console.warn("Échec d'écriture localStorage:", e); }
    }

    function scheduleRemoteSave() {
      if (!db || !currentCourseId) return;
      setSyncStatus('saving');
      clearTimeout(remoteSaveTimer);
      remoteSaveTimer = setTimeout(() => { remoteSaveTimer = null; syncUnsent(); }, 600);
    }
    // Envoie toutes les UE modifiées sur ce poste (aussi celles quittées pendant une coupure)
    function syncUnsent(retryOnly) {
      return Promise.all(Object.keys(unsent).filter(id => !retryOnly || (unsent[id].retry && !unsent[id].busy)).map(syncCourse));
    }

    async function syncCourse(courseId) {
      const u = unsent[courseId];
      if (!db || YEAR_RO || !u) return;
      if (u.busy) { await u.busy; return unsent[courseId] === u && u.retry ? syncCourse(courseId) : undefined; }
      let release;
      u.busy = new Promise(res => { release = res; });
      const open = () => courseId === currentCourseId;
      try {
        if (open()) setSyncStatus('saving');
        const sent = JSON.parse(u.payload), base = u.base, ref = yc(REMOTE_COLLECTION).doc(courseId);
        let result = null, notes = [];
        await db.runTransaction(async tx => {
          const snap = await tx.get(ref);
          notes = [];
          const remote = snap.exists ? parseRemote(snap) : null;
          result = remote ? mergeRegistre(base, sent, remote, notes) : cloneData(sent);
          if (remote && samePayload(result, remote)) { result = remote; return; }   // déjà en ligne : rien à écrire
          result.savedAt = new Date().toISOString();
          tx.set(ref, {data: JSON.stringify(result), savedAt: result.savedAt,
            codeUE: (result.adminMetadata && result.adminMetadata.codeUE) || "", courseTitle: result.courseTitle || ""});
        });
        if (unsent[courseId] !== u) return;   // remplacé entre-temps (ouverture d'un fichier)
        // Pendant l'envoi, l'utilisateur a pu continuer à encoder : ses nouvelles modifications sont remises par-dessus
        const cur = open() ? cloneData(buildPayload()) : JSON.parse(u.payload);
        const final = mergeRegistre(sent, cur, result, notes);
        const done = samePayload(final, result);
        final.savedAt = result.savedAt;
        const json = JSON.stringify(final);
        if (open()) {
          online = {id: courseId, p: result};
          lastSavedAt = result.savedAt;
          if (!samePayload(final, cur)) applyRegistre(final);
        }
        storeLocalJson(courseId, json);
        if (done) {
          dropUnsent(courseId);
          markLocalSynced(courseId, result.savedAt);
          if (open()) setSyncStatus('ok');
        } else {
          u.base = result; u.payload = json; u.retry = true;
          storeBase(courseId);
          if (!remoteSaveTimer) scheduleRemoteSave();
        }
        if (open()) showMergeNotice(notes);
      } catch (err) {
        console.warn("Échec d'écriture Firestore :", err);
        // réseau : nouvel essai automatique ; refus (droits, taille…) : seulement à la prochaine modification
        u.retry = !(err && ['permission-denied', 'invalid-argument', 'unauthenticated', 'read-only-year'].includes(err.code));
        if (open()) setSyncStatus('error', err && err.code);
      } finally {
        u.busy = null;
        release();
      }
    }
    setInterval(() => { if (!remoteSaveTimer) syncUnsent(true); }, 10000);
    window.addEventListener('online', () => syncUnsent(true));

    function stopRemoteSync() {
      if (remoteUnsub) { remoteUnsub(); remoteUnsub = null; }
      remoteCourseId = null;
    }

    // Écoute le document du cours : affiche la version en ligne, en y remettant les modifications locales pas encore envoyées
    function startRemoteSync(courseId) {
      if (!db) return;
      if (remoteCourseId === courseId && remoteUnsub) return;
      stopRemoteSync();
      remoteCourseId = courseId;
      remoteUnsub = yc(REMOTE_COLLECTION).doc(courseId).onSnapshot({includeMetadataChanges: true}, snap => {
        if (courseId !== currentCourseId) return;
        if (snap.metadata.hasPendingWrites) return;
        if (snap.metadata.fromCache) { setSyncStatus('error', 'unavailable'); return; }   // pas de version sûre du serveur : on attend la connexion
        flushGradeSave();   // points ou remarque en cours de frappe : comptés comme modification locale

        if (!snap.exists) {
          // Premier usage de cette UE en ligne : on envoie ce qu'on a en local
          online = {id: courseId, p: null};
          if (YEAR_RO) return;
          if (!unsent[courseId]) { const p = buildPayload(); if (lastSavedAt) p.savedAt = lastSavedAt; markUnsent(courseId, p); }
          scheduleRemoteSave();
          return;
        }

        let remote;
        try { remote = parseRemote(snap); } catch (e) { return; }
        if (!remote) return;
        const remoteTs = remote.savedAt || "";
        const wasKnown = online.id === courseId && online.p !== undefined;

        // Copie locale plus récente laissée par une ancienne version de l'application : réunie avec la version en ligne
        if (!unsent[courseId] && !wasKnown && !YEAR_RO && lastSavedAt && lastSavedAt > remoteTs) markUnsent(courseId, buildPayload());
        online = {id: courseId, p: remote};
        const u = unsent[courseId];

        if (!u) {
          markLocalSynced(courseId, remoteTs);
          if (wasKnown && remoteTs === lastSavedAt) { setSyncStatus('ok'); return; }   // déjà à jour
          lastSavedAt = remoteTs;
          storeLocalJson(courseId, JSON.stringify(remote));
          applyRegistre(remote);
          setSyncStatus('ok');
          return;
        }

        const notes = [], cur = cloneData(buildPayload());
        const merged = mergeRegistre(u.base, cur, remote, notes);
        merged.savedAt = new Date().toISOString();
        lastSavedAt = merged.savedAt;
        if (u.base !== BASE_REPLACE) u.base = remote;
        u.payload = JSON.stringify(merged);
        u.seq++;
        storeBase(courseId);
        storeLocalJson(courseId, u.payload);
        if (!samePayload(merged, cur)) applyRegistre(merged);
        showMergeNotice(notes);
        if (YEAR_RO) { setSyncStatus('error', 'read-only-year'); return; }
        u.retry = true;
        scheduleRemoteSave();
      }, err => {
        console.warn("Erreur d'écoute Firestore :", err);
        setSyncStatus('error', err && err.code);
      });
    }

    function storageKeyFor(courseId) {
      return STORAGE_PREFIX + courseId + YEAR_SUFFIX;
    }

    // -------------------------------------------------------------
    // PROTECTION DES DONNÉES : les registres (étudiants, présences, points) ne restent pas sur l'ordinateur sans utilisateur connecté.
    //  Règle de sûreté : une copie locale n'est effacée QUE si la même version (ou une plus récente) est confirmée en ligne ;
    //  dans le doute (hors ligne, accès refusé, travail pas encore envoyé), elle est conservée.
    // -------------------------------------------------------------
    const SYNCED_KEY = "CESNA_SYNCED_V1";   // { clé locale: savedAt confirmé en ligne } (aucune donnée d'étudiant)

    function readSyncedMarks() {
      try { return JSON.parse(localStorage.getItem(SYNCED_KEY)) || {}; } catch (e) { return {}; }
    }

    function markLocalSynced(courseId, savedAt) {
      if (!savedAt) return;
      try {
        const m = readSyncedMarks();
        m[storageKeyFor(courseId)] = savedAt;
        localStorage.setItem(SYNCED_KEY, JSON.stringify(m));
      } catch (e) { /* ignoré */ }
    }

    function localRegistreKeys() {
      try { return Object.keys(localStorage).filter(k => k.startsWith(STORAGE_PREFIX)); } catch (e) { return []; }
    }

    function localSavedAt(key) {
      try { return JSON.parse(localStorage.getItem(key)).savedAt || ''; } catch (e) { return null; }   // null : illisible, on ne touche à rien
    }

    // Efface les copies dont la version exacte est déjà confirmée en ligne (aucun accès réseau)
    function purgeSyncedLocalCopies() {
      const m = readSyncedMarks();
      localRegistreKeys().forEach(k => {
        const at = localSavedAt(k);
        if (hasStoredBase(k)) return;   // modifications pas encore envoyées
        if (at && m[k] === at) { try { localStorage.removeItem(k); delete m[k]; } catch (e) { /* ignoré */ } }
      });
      try { localStorage.setItem(SYNCED_KEY, JSON.stringify(m)); } catch (e) { /* ignoré */ }
    }

    // À la déconnexion : les copies sans repère (anciennes, ou écrites par une opération groupée) sont comparées à la version en ligne
    async function purgeLocalCopiesOnLogout() {
      purgeSyncedLocalCopies();
      if (!db) return;
      const onlineSavedAt = async (year, id) => {
        const col = year === LEGACY_YEAR ? db.collection(REMOTE_COLLECTION) : db.collection(YEARS_COLLECTION).doc(year).collection(REMOTE_COLLECTION);
        const snap = await col.doc(id).get({source: 'server'});
        if (!snap.exists) return null;
        const x = snap.data();
        return (typeof x.data === 'string' ? JSON.parse(x.data) : x.data).savedAt || '';
      };
      const jobs = localRegistreKeys().map(async k => {
        try {
          const rest = k.slice(STORAGE_PREFIX.length);
          const y = rest.match(/^(.*)__(20\d{2}-20\d{2})$/);
          if (hasStoredBase(k)) return;   // modifications pas encore envoyées : copie conservée
          const before = localSavedAt(k);
          const online = await onlineSavedAt(y ? y[2] : LEGACY_YEAR, y ? y[1] : rest);
          if (before && online && online >= before && localSavedAt(k) === before) localStorage.removeItem(k);
        } catch (e) { /* hors ligne ou accès refusé : copie conservée */ }
      });
      // Ancienne sauvegarde unique (V2) : même contrôle, sinon elle recréerait une copie locale à chaque ouverture de la page
      jobs.push((async () => {
        try {
          const old = JSON.parse(localStorage.getItem(LEGACY_STORAGE_KEY) || 'null');
          const c = old && old.savedAt && courses.find(x => x.codeUE === ((old.adminMetadata || {}).codeUE));
          if (!c) return;
          const online = await onlineSavedAt(LEGACY_YEAR, c.id);
          if (online && online >= old.savedAt) localStorage.removeItem(LEGACY_STORAGE_KEY);
        } catch (e) { /* conservée */ }
      })());
      await withTimeout(Promise.all(jobs), 6000);
    }

    // N'attend jamais plus de `ms` (hors ligne, une écriture Firestore ne se termine pas)
    function withTimeout(promise, ms) {
      return Promise.race([promise, new Promise(r => setTimeout(r, ms))]);
    }

    function blankAdminMetadata() {
      return {
        academicYear: YEAR,
        section: "Bachelier en Informatique de gestion",
        codeUE: "",
        intituleUE: "",
        teacher: "",
        periods: "",
        dateDebut: "",
        date110: "",
        date510: "",
        dateFin: ""
      };
    }

    function resetInMemoryData() {
      lastSavedAt = "";
      courseTitle = "";
      adminMetadata = blankAdminMetadata();
      students = [];
      sessions = [];
      attendanceData = {};
      abandonedStudents = {};
      grades = {};
      aaGrades = {};
      cdeValidation = null;
      studentNotes = {};
      session2Date = '';
    }

    // Reprend l'ancienne sauvegarde unique et la range dans le bon cours (si reconnu par son code UE)
    function migrateLegacyData() {
      if (YEAR !== LEGACY_YEAR) return;
      try {
        const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        const code = parsed.adminMetadata && parsed.adminMetadata.codeUE;
        const match = courses.find(c => c.codeUE === code);
        if (match && !localStorage.getItem(storageKeyFor(match.id))) {
          localStorage.setItem(storageKeyFor(match.id), raw);
        }
        // On ne supprime pas l'ancienne clé : elle reste comme filet de sécurité
      } catch (e) {
        console.warn("Migration des anciennes données impossible :", e);
      }
    }

