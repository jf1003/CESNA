    // -------------------------------------------------------------
    // CATALOGUE DES COURS (CRUD) : stocké dans Firestore, collection "cours"
    // -------------------------------------------------------------
    const COURSES_LS_KEY = "CESNA_COURSES_V2" + YEAR_SUFFIX;
    const COURSES_COLLECTION = "catalogue_ue";
    const DEFAULT_COURSE_FIELDS = {
      section: "", bloc: "", codeUE: "", intituleUE: "", titre: "", enseignant: "À définir", periodes: "",
      nbAA: "", aaLabels: [], localId: "", localLabel: "", localSessions: {}, dateDebut: "", date110: "", date510: "", dateFin: ""
    };
    let courses = [];

    function isValidCourse(c) {
      return !!(c && c.id && String(c.codeUE || '').trim() && String(c.titre || c.intituleUE || '').trim());
    }

    function loadCoursesLocal() {
      try {
        const raw = localStorage.getItem(COURSES_LS_KEY);
        if (raw) {
          const arr = JSON.parse(raw);
          if (Array.isArray(arr)) {
            const valid = arr.map(c => Object.assign({}, DEFAULT_COURSE_FIELDS, c)).filter(isValidCourse);
            if (valid.length > 0) return valid;
          }
        }
      } catch (e) { /* on retombe sur la liste de départ */ }
      return OFFICIAL_COURSES.map(c => Object.assign({}, DEFAULT_COURSE_FIELDS, c));
    }

    function saveCoursesLocal() {
      try { localStorage.setItem(COURSES_LS_KEY, JSON.stringify(courses)); } catch (e) { /* ignoré */ }
    }

    function sortedCourses() {
      return courses.slice().sort((a, b) =>
        (a.section || '').localeCompare(b.section || '', 'fr') ||
        (a.bloc || '').localeCompare(b.bloc || '', 'fr') ||
        String(a.codeUE || '').localeCompare(String(b.codeUE || ''), 'fr', {numeric: true}));
    }

    function setCoursesStatus(msg) {
      const el = document.getElementById('coursesSyncMsg');
      if (el) {
        el.textContent = msg || '';
        el.classList.toggle('hidden', !msg);
      }
      const btn = document.getElementById('coursesBtn');
      if (btn) {
        btn.textContent = msg ? '⚠ Gérer les cours' : '⚙ Gérer les cours';
        btn.title = msg || '';
      }
    }

    function applyCourseToMetadata(c) {
      if (!c) return;
      const real = v => v && String(v).trim() && v !== 'À définir';
      if (c.section) adminMetadata.section = c.section;
      if (c.codeUE) adminMetadata.codeUE = c.codeUE;
      if (c.intituleUE || c.titre) adminMetadata.intituleUE = c.intituleUE || c.titre;
      if (real(c.enseignant)) adminMetadata.teacher = c.enseignant;
      else if (!adminMetadata.teacher) adminMetadata.teacher = c.enseignant || '';
      if (c.periodes) adminMetadata.periods = c.periodes;
      adminMetadata.dateDebut = c.dateDebut || '';
      adminMetadata.date110 = c.date110 || '';
      adminMetadata.date510 = c.date510 || '';
      adminMetadata.dateFin = c.dateFin || '';
    }

    function applyCurrentCourseToMetadata() {
      if (!currentCourseId) return;
      applyCourseToMetadata(courses.find(c => c.id === currentCourseId));
    }

    function buildCourseSelector() {
      const select = document.getElementById('courseSelector');
      const keep = currentCourseId || "";
      const q = courseSearchNorm((document.getElementById('courseSearch') || {}).value || '');
      select.innerHTML = '<option value="">-- Sélectionner un cours dans la liste --</option>';
      const groups = {};
      const order = [];
      sortedCourses().filter(c => canAccessCourse(c.id) && (!q || c.id === keep ||
        courseSearchNorm([c.codeUE, c.titre, c.intituleUE, c.section, c.bloc, c.enseignant].join(' ')).includes(q))).forEach(c => {
        const label = (c.bloc && c.bloc !== c.section) ? `${c.section} · ${c.bloc}` : (c.section || c.bloc || 'Autres');
        if (!groups[label]) { groups[label] = []; order.push(label); }
        groups[label].push(c);
      });
      order.forEach(label => {
        const optgroup = document.createElement('optgroup');
        optgroup.label = `--- ${label} ---`;
        groups[label].forEach(c => {
          const opt = document.createElement('option');
          opt.value = c.id;
          opt.textContent = `${c.codeUE} - ${c.titre || c.intituleUE}`;
          optgroup.appendChild(opt);
        });
        select.appendChild(optgroup);
      });
      select.value = keep;
    }

    // Recherche d'UE (champ à côté du menu déroulant) : filtre la liste ; Entrée, ou une seule UE trouvée, ouvre l'UE
    function courseSearchNorm(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(); }
    let courseSearchTimer = null;
    function onCourseSearch(enter) {
      clearTimeout(courseSearchTimer);
      buildCourseSelector();
      const inp = document.getElementById('courseSearch'), select = document.getElementById('courseSelector');
      const hits = Array.from(select.options).filter(o => o.value && o.value !== currentCourseId);
      const pick = () => {
        if (!inp.value.trim()) return;
        const cur = Array.from(select.options).filter(o => o.value && o.value !== currentCourseId);
        if (!cur.length) return;
        const id = cur[0].value;
        inp.value = '';
        buildCourseSelector();
        select.value = id;
        onSelectOfficialCourse(id);
      };
      if (enter) { if (hits.length) pick(); return; }
      if (hits.length === 1) courseSearchTimer = setTimeout(pick, 700);   // une seule UE trouvée : ouverture automatique
    }

    function onCoursesChanged() {
      buildCourseSelector();
      refreshLocalBadge();
      renderCoursesList();
      if (currentCourseId) {
        const c = courses.find(x => x.id === currentCourseId);
        if (!c) {
          alert("Le cours affiché a été retiré de la liste.");
          onSelectOfficialCourse('');
          return;
        }
        applyCourseToMetadata(c);
        syncMetadataInputs();
        renderTable();
      }
    }

    function startCoursesSync() {
      if (!db) return;
      yc(COURSES_COLLECTION).onSnapshot(snap => {
        let hasMeta = false;
        const list = [];
        snap.forEach(d => {
          if (d.id === '_meta') { hasMeta = true; return; }
          if (d.id.startsWith('_')) return;
          const c = Object.assign({}, DEFAULT_COURSE_FIELDS, d.data(), {id: d.id});
          if (isValidCourse(c)) list.push(c);
        });

        if (!hasMeta) {
          if (!snap.metadata.fromCache && isLoggedAdmin()) seedCoursesRemote();
          return;
        }
        courses = list;
        saveCoursesLocal();
        setCoursesStatus('');
        onCoursesChanged();
      }, err => {
        console.warn("Erreur Firestore (cours) :", err);
        setCoursesStatus(err && err.code === 'permission-denied'
          ? "Liste des cours non synchronisée : ajoutez la collection « catalogue_ue » dans les règles Firestore."
          : "Liste des cours non synchronisée (hors ligne ?).");
      });
    }

    function seedCoursesRemote() {
      if (YEAR_RO || YEAR !== LEGACY_YEAR) return;   // le catalogue d'une nouvelle année est copié à sa création, jamais ré-initialisé
      const batch = db.batch();
      courses.forEach(c => {
        const {id, ...data} = c;
        batch.set(yc(COURSES_COLLECTION).doc(id), data);
      });
      batch.set(yc(COURSES_COLLECTION).doc('_meta'), {seeded: true, at: new Date().toISOString()});
      batch.commit().catch(err => {
        console.warn("Initialisation de la liste des cours impossible :", err);
        setCoursesStatus(err && err.code === 'permission-denied'
          ? "Liste des cours non synchronisée : ajoutez la collection « catalogue_ue » dans les règles Firestore."
          : "Liste des cours non synchronisée (hors ligne ?).");
      });
    }

    // Liste déroulante des enseignants (annuaire) dans « Gérer la liste des cours »
    let courseTeacherChoices = [];
    async function loadCourseTeacherChoices() {
      const sel = document.getElementById('cmEnseignantPick');
      if (!sel) return;
      let list = [];
      try {
        if (db) {
          const snap = await db.collection(DIRECTORY_COLLECTION).get();
          snap.forEach(d => { const x = d.data(); if (x.actif !== false) list.push({email: d.id, nom: x.nom, prenom: x.prenom}); });
        }
      } catch (e) { console.warn("Annuaire illisible :", e); }
      if (!list.length && typeof teachersList !== 'undefined') list = teachersList.filter(t => t.actif !== false);
      if (!list.some(t => t.email === SUPER_ADMIN_EMAIL)) list.push({email: SUPER_ADMIN_EMAIL, nom: 'SMEERS', prenom: 'Jean-François'});
      courseTeacherChoices = list.map(teacherLabel).filter(Boolean).sort((a, b) => a.localeCompare(b, 'fr'));
      sel.innerHTML = '<option value="">➕ Choisir dans la liste des enseignants…</option>' +
        courseTeacherChoices.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('');
    }
    // Choix dans la liste : remplace « À définir »/vide, sinon s'ajoute (co-enseignants séparés par « + »)
    function pickCourseTeacher(sel) {
      const name = sel.value;
      sel.value = '';
      if (!name) return;
      const inp = document.getElementById('cmEnseignant');
      const cur = inp.value.trim();
      const parts = cur ? cur.split(/\s*\+\s*/).filter(x => x && !/^à définir$/i.test(x)) : [];
      if (!parts.includes(name)) parts.push(name);
      inp.value = parts.join(' + ');
    }

    function openCoursesModal() {
      if (roBlock()) return;
      loadCourseTeacherChoices();
      fillLocalSelect();
      renderCoursesList();
      resetCourseForm();
      document.getElementById('coursesModal').classList.remove('hidden');
    }

    function closeCoursesModal() {
      document.getElementById('coursesModal').classList.add('hidden');
    }

    function renderCoursesList() {
      const tbody = document.getElementById('coursesListBody');
      if (!tbody) return;
      tbody.innerHTML = '';
      sortedCourses().forEach(c => {
        const tr = document.createElement('tr');
        tr.className = "hover:bg-yellow-50";
        tr.innerHTML = `
          <td class="px-2 py-1 font-mono text-[11px]">${escapeHtml(c.codeUE)}</td>
          <td class="px-2 py-1 font-semibold">${escapeHtml(c.titre || c.intituleUE)}</td>
          <td class="px-2 py-1 text-slate-600">${escapeHtml(c.bloc)}${(c.autres || []).length ? ` <span class="text-sky-700" title="Aussi donnée à : ${escapeHtml(c.autres.map(a => [a.section, a.bloc].filter(Boolean).join(' · ')).join(' + '))}">+${c.autres.length}</span>` : ''}</td>
          <td class="px-2 py-1">${c.nbAA ? escapeHtml(String(c.nbAA)) : '<span class="text-amber-600 font-semibold">à renseigner</span>'}</td>
          <td class="px-2 py-1 admin-only">${c.localLabel ? escapeHtml(c.localLabel) : '<span class="text-slate-300">–</span>'}</td>
          <td class="px-2 py-1">${escapeHtml(fmtIsoToFr(c.dateDebut)) || '<span class="text-slate-300">–</span>'}</td>
          <td class="px-2 py-1">${escapeHtml(fmtIsoToFr(c.dateFin)) || '<span class="text-slate-300">–</span>'}</td>
          <td class="px-2 py-1 text-right whitespace-nowrap">
            <button class="px-1.5 py-0.5 text-blue-700 hover:bg-blue-100 rounded font-semibold" onclick="editCourse('${c.id}')">Modifier</button>
            <button class="px-1.5 py-0.5 text-rose-700 hover:bg-rose-100 rounded font-semibold" onclick="deleteCourse('${c.id}')" title="Supprimer ce cours">🗑</button>
          </td>`;
        tbody.appendChild(tr);
      });

      const fill = (id, values) => {
        const dl = document.getElementById(id);
        if (!dl) return;
        dl.innerHTML = '';
        [...new Set(values.filter(Boolean))].forEach(v => {
          const o = document.createElement('option');
          o.value = v;
          dl.appendChild(o);
        });
      };
      fill('cmSectionList', courses.map(c => c.section));
      fill('cmBlocList', courses.map(c => c.bloc));
      renderCmAutres(Array.from(document.querySelectorAll('#cmAutres .cmAutre:checked')).map(x => { const i = x.value.indexOf('|'); return {section: x.value.slice(0, i), bloc: x.value.slice(i + 1)}; }));
    }

    const COURSE_FORM_FIELDS = {
      cmTitre: 'titre', cmCodeUE: 'codeUE', cmSection: 'section', cmBloc: 'bloc',
      cmEnseignant: 'enseignant', cmPeriodes: 'periodes', cmNbAA: 'nbAA', cmLocal: 'localId',
      cmDateDebut: 'dateDebut', cmDate110: 'date110', cmDate510: 'date510', cmDateFin: 'dateFin'
    };

    function renderCmAutres(selected) {
      const box = document.getElementById('cmAutres'); if (!box) return;
      const sel = new Set((selected || []).map(a => grpKey(a.section, a.bloc)));
      const all = new Map();
      courses.forEach(c => courseGroupsOf(c).forEach(g => { if (g.section) all.set(g.key, g); }));
      sel.forEach(k => { if (!all.has(k)) { const [section, bloc] = k.split('|'); all.set(k, {section, bloc, key: k}); } });
      const list = Array.from(all.values()).sort((a, b) => (a.section + a.bloc).localeCompare(b.section + b.bloc, 'fr', {numeric: true}));
      box.innerHTML = list.map(g => `<label class="flex items-center gap-1"><input type="checkbox" class="cmAutre" value="${escapeHtml(g.key)}"${sel.has(g.key) ? ' checked' : ''}> ${escapeHtml([g.section, g.bloc].filter(Boolean).join(' · '))}</label>`).join('') || '<span class="text-slate-400">Aucun autre bloc encore.</span>';
    }
    function readCmAutres(section, bloc) {
      const own = grpKey(section, bloc);
      return Array.from(document.querySelectorAll('#cmAutres .cmAutre:checked')).map(x => x.value).filter(k => k !== own).map(k => { const i = k.indexOf('|'); return {section: k.slice(0, i), bloc: k.slice(i + 1)}; });
    }
    function resetCourseForm() {
      document.getElementById('cmEditId').value = '';
      Object.keys(COURSE_FORM_FIELDS).forEach(id => { document.getElementById(id).value = ''; });
      document.getElementById('courseFormTitle').textContent = 'Nouveau cours';
      renderCmAutres([]);
    }

    function editCourse(id) {
      const c = courses.find(x => x.id === id);
      if (!c) return;
      document.getElementById('cmEditId').value = c.id;
      Object.keys(COURSE_FORM_FIELDS).forEach(fid => {
        const key = COURSE_FORM_FIELDS[fid];
        document.getElementById(fid).value = (key === 'titre' ? (c.titre || c.intituleUE) : c[key]) || '';
      });
      renderCmAutres(c.autres || []);
      document.getElementById('courseFormTitle').textContent = `Modifier : ${c.codeUE}`;
      document.getElementById('cmTitre').focus();
    }

    function saveCourseForm() {
      const v = id => document.getElementById(id).value.trim();
      const codeUE = v('cmCodeUE');
      const titre = v('cmTitre');
      if (!codeUE || !titre) {
        alert("Le code UE et l'intitulé sont obligatoires.");
        return;
      }
      const editId = document.getElementById('cmEditId').value;
      if (courses.some(c => c.codeUE === codeUE && c.id !== editId) &&
          !confirm(`Le code UE ${codeUE} existe déjà dans la liste. Créer quand même ?`)) return;

      const nbRaw = v('cmNbAA');
      let nbAA = '';
      if (nbRaw) {
        const n = parseInt(nbRaw, 10);
        if (!(n >= 1 && n <= MAX_AA)) { alert(`Le nombre d'AA doit être compris entre 1 et ${MAX_AA}.`); return; }
        nbAA = n;
      }
      const prev = courses.find(c => c.id === editId);
      const keptLabels = prev && Array.isArray(prev.aaLabels) ? prev.aaLabels.slice(0, nbAA || MAX_AA) : [];
      if (!nbAA && keptLabels.length) nbAA = keptLabels.length;
      let roomIdKept = (document.getElementById('cmLocal') || {}).value || '';
      if (!roomIdKept && prev && prev.localId && !locaux.length) roomIdKept = prev.localId; // liste des locaux non chargée
      const id = editId || ('c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5));
      const section = v('cmSection') || 'Autres';
      upsertCourse(Object.assign({}, prev || {}, {
        id,
        section,
        bloc: v('cmBloc') || section,
        autres: readCmAutres(section, v('cmBloc') || section),
        codeUE,
        intituleUE: titre,
        titre,
        enseignant: v('cmEnseignant') || 'À définir',
        periodes: v('cmPeriodes'),
        nbAA,
        aaLabels: keptLabels,
        localId: roomIdKept,
        localLabel: roomIdKept ? ((locaux.find(r => r.id === roomIdKept) || {}).implantation ? roomShort(locaux.find(r => r.id === roomIdKept)) : ((prev && prev.localLabel) || '')) : '',
        localSessions: (prev && prev.localSessions) || {},
        dateDebut: v('cmDateDebut'),
        date110: v('cmDate110'),
        date510: v('cmDate510'),
        dateFin: v('cmDateFin')
      }));
      resetCourseForm();
    }

    function upsertCourse(course) {
      const i = courses.findIndex(c => c.id === course.id);
      if (i >= 0) courses[i] = course; else courses.push(course);
      saveCoursesLocal();
      if (db) {
        const {id, ...data} = course;
        yc(COURSES_COLLECTION).doc(id).set(data).catch(err => {
          console.warn("Échec d'écriture du cours :", err);
          setCoursesStatus(err && err.code === 'permission-denied'
            ? "Liste des cours non synchronisée : ajoutez la collection « catalogue_ue » dans les règles Firestore."
            : "Liste des cours non synchronisée (hors ligne ?).");
        });
      }
      onCoursesChanged();
    }

    function deleteCourse(id) {
      if (roBlock()) return;
      const c = courses.find(x => x.id === id);
      if (!c) return;
      let hasRegistre = false;
      try { hasRegistre = localStorage.getItem(storageKeyFor(id)) !== null; } catch (e) {}
      const msg = `Supprimer le cours « ${c.codeUE} - ${c.titre || c.intituleUE} » de la liste ?` +
        (hasRegistre ? "\n\nUn registre de présences existe pour ce cours : il n'est pas effacé de la base, mais le cours ne sera plus sélectionnable." : "");
      if (!confirm(msg)) return;
      if (currentCourseId === id) onSelectOfficialCourse('');
      courses = courses.filter(x => x.id !== id);
      saveCoursesLocal();
      if (db) {
        yc(COURSES_COLLECTION).doc(id).delete().catch(err => {
          console.warn("Échec de suppression du cours :", err);
          setCoursesStatus("La suppression n'a pas pu être synchronisée (règles Firestore ou hors ligne).");
        });
      }
      onCoursesChanged();
    }

    function onSelectOfficialCourse(courseId) {
      flushGradeSave();   // un commentaire en cours de frappe est enregistré avant de changer d'UE
      if (courseId && !canAccessCourse(courseId)) {
        alert("Vous n'avez pas accès à ce cours.");
        document.getElementById('courseSelector').value = currentCourseId || "";
        return;
      }
      if (!courseId) {
        stopRemoteSync();
        currentCourseId = null;
        resetInMemoryData();
        document.getElementById('courseTitleInput').value = "";
        syncMetadataInputs();
        updateCourseUI();
        renderTable();
        return;
      }
      const found = courses.find(c => c.id === courseId);
      if (!found) return;

      currentCourseId = found.id;
      resetInMemoryData();

      const hadSaved = loadFromStorage();
      if (!hadSaved) {
        courseTitle = `${found.titre} (${found.bloc})`;
        adminMetadata.section = found.section;
        adminMetadata.codeUE = found.codeUE;
        adminMetadata.intituleUE = found.intituleUE;
        adminMetadata.teacher = found.enseignant;
        adminMetadata.periods = found.periodes;
      }
      applyCourseToMetadata(found);

      document.getElementById('courseTitleInput').value = courseTitle;
      syncMetadataInputs();
      updateCourseUI();
      renderTable();
      if (db) {
        setSyncStatus('saving');
        startRemoteSync(found.id);
      } else if (!hadSaved) {
        indicateSaving();
        saveToStorage();
      } else {
        indicateSaved();
      }
    }

    function updateCourseUI() {
      const input = document.getElementById('courseTitleInput');
      if (input) {
        input.disabled = !currentCourseId;
        input.placeholder = currentCourseId ? "Intitulé du cours" : "Choisissez votre UE dans le menu déroulant";
      }
      const sel = document.getElementById('courseSelector');
      if (sel) sel.value = currentCourseId || "";
      refreshLocalBadge();
    }

    function ensureCourseSelected() {
      if (currentCourseId) return true;
      alert("Choisissez d'abord votre UE dans le menu déroulant.");
      const sel = document.getElementById('courseSelector');
      if (sel) sel.focus();
      return false;
    }

    function syncMetadataInputs() {
      document.getElementById('metaAcademicYear').value = adminMetadata.academicYear || "";
      document.getElementById('metaSection').value = adminMetadata.section || "";
      document.getElementById('metaCodeUE').value = adminMetadata.codeUE || "";
      document.getElementById('metaIntituleUE').value = adminMetadata.intituleUE || "";
      document.getElementById('metaTeacher').value = adminMetadata.teacher || "";
      document.getElementById('metaPeriods').value = adminMetadata.periods || "";
      document.getElementById('metaDateDebut').value = adminMetadata.dateDebut || "";
      document.getElementById('metaDate110').value = adminMetadata.date110 || "";
      document.getElementById('metaDate510').value = adminMetadata.date510 || "";
      document.getElementById('metaDateFin').value = adminMetadata.dateFin || "";
    }

    function saveAdminMetadata() {
      adminMetadata.academicYear = document.getElementById('metaAcademicYear').value;
      adminMetadata.section = document.getElementById('metaSection').value;
      adminMetadata.codeUE = document.getElementById('metaCodeUE').value;
      adminMetadata.intituleUE = document.getElementById('metaIntituleUE').value;
      adminMetadata.teacher = document.getElementById('metaTeacher').value;
      adminMetadata.periods = document.getElementById('metaPeriods').value;
      adminMetadata.dateDebut = document.getElementById('metaDateDebut').value;
      adminMetadata.date110 = document.getElementById('metaDate110').value;
      adminMetadata.date510 = document.getElementById('metaDate510').value;
      adminMetadata.dateFin = document.getElementById('metaDateFin').value;
      indicateSaving();
      saveToStorage();
    }

    function toggleDataPanel() {
      const p = document.getElementById('courseDataPanel');
      p.classList.toggle('hidden');
    }

    function saveToStorage() {
      if (!currentCourseId || YEAR_RO) return;   // année archivée : jamais d'écriture
      const payload = buildPayload();
      lastSavedAt = payload.savedAt;

      try {
        localStorage.setItem(storageKeyFor(currentCourseId), JSON.stringify(payload));
        if (!db) indicateSaved();
      } catch (e) {
        console.warn("Échec d'écriture localStorage:", e);
      }
      markUnsent(currentCourseId, payload);
      scheduleRemoteSave();
    }

    function loadFromStorage() {
      if (!currentCourseId) return false;
      online = {id: currentCourseId, p: undefined};
      try {
        const raw = localStorage.getItem(storageKeyFor(currentCourseId)) || (unsent[currentCourseId] ? unsent[currentCourseId].payload : null);
        if (raw) {
          const parsed = JSON.parse(raw);
          courseTitle = parsed.courseTitle || "";
          adminMetadata = Object.assign(blankAdminMetadata(), parsed.adminMetadata || {});

          students = parsed.students || [];
          sessions = parsed.sessions || [];
          attendanceData = parsed.attendanceData || {};
          abandonedStudents = parsed.abandonedStudents || {};
          grades = parsed.grades || {};
          aaGrades = parsed.aaGrades || {};
          cdeValidation = parsed.cdeValidation || null;
          studentNotes = parsed.studentNotes || {};
          session2Date = parsed.session2Date || '';
          lastSavedAt = parsed.savedAt || "";
          restoreUnsent(currentCourseId, raw);
          return true;
        }
      } catch (e) {
        console.error("Erreur de chargement des données locales :", e);
      }
      return false;
    }

    function indicateSaved() {
      const badge = document.getElementById('saveStatusBadge');
      if (badge) {
        badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-500"></span> Sauvegardé`;
        badge.className = "inline-flex items-center gap-1 text-emerald-700 font-medium";
      }
    }

    function indicateSaving() {
      const badge = document.getElementById('saveStatusBadge');
      if (badge) {
        badge.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-500 animate-ping"></span> Sauvegarde...`;
        badge.className = "inline-flex items-center gap-1 text-amber-700 font-medium";
      }
    }

    function onCourseTitleChange(val) {
      indicateSaving();
      courseTitle = val;
      saveToStorage();
    }

    function createNewCourse() {
      if (roBlock()) return;
      if (!ensureCourseSelected()) return;
      if (confirm("Voulez-vous vider le registre de ce cours (étudiants, séances, pointages, points) ? Pensez à faire 'Sauvegarder' pour archiver le fichier actuel.")) {
        const found = courses.find(c => c.id === currentCourseId);
        resetInMemoryData();
        if (found) {
          courseTitle = `${found.titre} (${found.bloc})`;
          adminMetadata.section = found.section;
          adminMetadata.codeUE = found.codeUE;
          adminMetadata.intituleUE = found.intituleUE;
          adminMetadata.teacher = found.enseignant;
          adminMetadata.periods = found.periodes;
          applyCourseToMetadata(found);
        }
        document.getElementById('courseTitleInput').value = courseTitle;
        syncMetadataInputs();
        saveToStorage();
        renderTable();
      }
    }

