    // -------------------------------------------------------------
    // GESTION DES ENSEIGNANTS ET ADMINISTRATEURS (réservé aux admins)
    // -------------------------------------------------------------
    let teachersList = [];
    let tmSelected = new Set();   // ids des cours cochés dans le formulaire

    function setTeachersMsg(text, ok) {
      const el = document.getElementById('teachersMsg');
      if (!el) return;
      el.textContent = text || '';
      el.classList.toggle('hidden', !text);
      el.classList.toggle('text-rose-700', !ok);
      el.classList.toggle('text-emerald-700', !!ok);
    }

    async function saveTeacherDocs(t) {
      const email = normEmail(t.email);
      const actif = t.actif !== false;
      const batch = db.batch();
      batch.set(db.collection(TEACHERS_COLLECTION).doc(email), {
        nom: t.nom || '', prenom: t.prenom || '', email: email,
        role: t.role === 'admin' ? 'admin' : 'teacher', actif: actif,
        courseIds: Array.isArray(t.courseIds) ? t.courseIds : [],
        aliases: Array.isArray(t.aliases) ? t.aliases.filter(a => a && a !== email) : []   // anciennes adresses : les séances déjà planifiées à son nom lui restent attribuées
      });
      batch.set(db.collection(DIRECTORY_COLLECTION).doc(email), {nom: t.nom || '', prenom: t.prenom || '', actif: actif});
      await batch.commit();
    }

    async function openTeachersModal() {
      if (!isLoggedAdmin()) return;
      document.getElementById('teachersModal').classList.remove('hidden');
      resetTeacherForm();
      await loadTeachers();
    }

    function closeTeachersModal() {
      document.getElementById('teachersModal').classList.add('hidden');
    }

    async function loadTeachers() {
      try {
        const snap = await db.collection(TEACHERS_COLLECTION).get();
        teachersList = snap.docs.map(d => Object.assign({}, d.data(), {email: d.id}));
        teachersList.sort((a, b) => teacherLabel(a).localeCompare(teacherLabel(b), 'fr'));
        setTeachersMsg('');
      } catch (e) {
        setTeachersMsg("Impossible de charger la liste : " + authErrorText(e), false);
      }
      renderTeachersList();
    }

    function renderTeachersList() {
      const tbody = document.getElementById('teachersListBody');
      if (!tbody) return;
      tbody.innerHTML = '';
      if (teachersList.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="px-2 py-4 text-center text-slate-400">Aucun enseignant pour le moment.</td></tr>';
        return;
      }
      teachersList.forEach(t => {
        const q = encodeURIComponent(t.email);
        const isAdmin = t.role === 'admin';
        const ids = Array.isArray(t.courseIds) ? t.courseIds : [];
        const names = ids.map(id => { const c = courses.find(x => x.id === id); return c ? `${c.codeUE} - ${c.titre || c.intituleUE}` : null; }).filter(Boolean);
        const coursesCell = isAdmin
          ? '<span class="text-slate-500">Tous (admin)</span>'
          : `<span title="${escapeHtml(names.join('\n'))}">${names.length} cours</span>`;
        const locked = t.email === sessionUser.email || t.email === SUPER_ADMIN_EMAIL;
        const tr = document.createElement('tr');
        tr.className = "hover:bg-yellow-50";
        tr.innerHTML = `
          <td class="px-2 py-1 font-semibold"><button class="text-left text-[#0a3a60] hover:underline font-semibold" onclick="openTeacherSchedule(decodeURIComponent('${q}'))" title="Voir son horaire (jour, semaine, mois, année)">${escapeHtml(teacherLabel(t))}</button></td>
          <td class="px-2 py-1 font-mono text-[11px]">${escapeHtml(t.email)}</td>
          <td class="px-2 py-1">${isAdmin ? '<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold text-[10px]">Admin</span>' : 'Enseignant'}</td>
          <td class="px-2 py-1">${coursesCell}</td>
          <td class="px-2 py-1">${t.actif === false ? '<span class="text-rose-700 font-bold">⛔ Bloqué</span>' : '<span class="text-emerald-700 font-bold">✔ Actif</span>'}</td>
          <td class="px-2 py-1 text-right whitespace-nowrap">
            <button class="px-1.5 py-0.5 text-blue-700 hover:bg-blue-100 rounded font-semibold" onclick="editTeacher(decodeURIComponent('${q}'))">Modifier</button>
            ${isAdmin || t.actif === false ? '' : `<button class="px-1.5 py-0.5 text-fuchsia-700 hover:bg-fuchsia-100 rounded font-semibold" onclick="startViewAs(decodeURIComponent('${q}'))" title="Voir l'application comme cet enseignant (lecture seule)">👁 Voir</button>`}
            <button class="px-1.5 py-0.5 text-slate-700 hover:bg-slate-200 rounded" onclick="resendTeacherInvite(decodeURIComponent('${q}'))" title="Renvoyer le mail de création / réinitialisation du mot de passe">✉</button>
            ${locked ? '' : `<button class="px-1.5 py-0.5 text-rose-700 hover:bg-rose-100 rounded font-semibold" onclick="deleteTeacher(decodeURIComponent('${q}'))" title="Supprimer">🗑</button>`}
          </td>`;
        tbody.appendChild(tr);
      });
    }

    function renderTeacherCourseChecks() {
      const box = document.getElementById('tmCourses');
      if (!box) return;
      const filter = document.getElementById('tmCourseFilter').value.trim().toLowerCase();
      box.innerHTML = '';
      const groups = {};
      const order = [];
      sortedCourses().forEach(c => {
        const label = (c.bloc && c.bloc !== c.section) ? `${c.section} · ${c.bloc}` : (c.section || c.bloc || 'Autres');
        if (!groups[label]) { groups[label] = []; order.push(label); }
        groups[label].push(c);
      });
      order.forEach(label => {
        const rows = groups[label].filter(c => !filter || `${c.codeUE} - ${c.titre || c.intituleUE}`.toLowerCase().includes(filter));
        if (rows.length === 0) return;
        const div = document.createElement('div');
        div.innerHTML = `<div class="font-bold text-[11px] text-slate-600 mt-1">${escapeHtml(label)}</div>`;
        rows.forEach(c => {
          const row = document.createElement('label');
          row.className = 'flex items-start gap-1.5 py-0.5 cursor-pointer hover:bg-yellow-50';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.className = 'mt-0.5';
          cb.checked = tmSelected.has(c.id);
          cb.onchange = () => { if (cb.checked) tmSelected.add(c.id); else tmSelected.delete(c.id); };
          const span = document.createElement('span');
          span.textContent = `${c.codeUE} - ${c.titre || c.intituleUE}`;
          row.appendChild(cb);
          row.appendChild(span);
          div.appendChild(row);
        });
        box.appendChild(div);
      });
      if (!box.children.length) box.innerHTML = '<p class="text-slate-400">Aucun cours.</p>';
    }

    function onTeacherRoleChange() {
      document.getElementById('tmAdminNote').classList.toggle('hidden', document.getElementById('tmRole').value !== 'admin');
    }

    function resetTeacherForm() {
      document.getElementById('tmEditEmail').value = '';
      ['tmNom', 'tmPrenom', 'tmEmail', 'tmCourseFilter'].forEach(id => { document.getElementById(id).value = ''; });
      document.getElementById('tmEmail').readOnly = false;
      document.getElementById('tmRole').value = 'teacher';
      document.getElementById('tmRole').disabled = false;
      document.getElementById('tmActif').checked = true;
      document.getElementById('tmActif').disabled = false;
      document.getElementById('teacherFormTitle').textContent = 'Nouvel enseignant';
      tmSelected = new Set();
      onTeacherRoleChange();
      renderTeacherCourseChecks();
    }

    function editTeacher(email) {
      const t = teachersList.find(x => x.email === email);
      if (!t) return;
      document.getElementById('tmEditEmail').value = t.email;
      document.getElementById('tmNom').value = t.nom || '';
      document.getElementById('tmPrenom').value = t.prenom || '';
      document.getElementById('tmEmail').value = t.email;
      document.getElementById('tmEmail').readOnly = (t.email === SUPER_ADMIN_EMAIL || t.email === sessionUser.email);   // l'adresse du compte principal ou de l'administrateur connecté reste verrouillée
      document.getElementById('tmRole').value = t.role === 'admin' ? 'admin' : 'teacher';
      document.getElementById('tmActif').checked = t.actif !== false;
      const locked = t.email === sessionUser.email || t.email === SUPER_ADMIN_EMAIL;   // on ne peut pas se retirer ses propres droits
      document.getElementById('tmRole').disabled = locked;
      document.getElementById('tmActif').disabled = locked;
      document.getElementById('tmCourseFilter').value = '';
      document.getElementById('teacherFormTitle').textContent = `Modifier : ${teacherLabel(t)}`;
      tmSelected = new Set(Array.isArray(t.courseIds) ? t.courseIds : []);
      onTeacherRoleChange();
      renderTeacherCourseChecks();
      document.getElementById('tmNom').focus();
    }

    async function saveTeacherForm() {
      const nom = document.getElementById('tmNom').value.trim();
      const prenom = document.getElementById('tmPrenom').value.trim();
      const email = normEmail(document.getElementById('tmEmail').value);
      const editEmail = document.getElementById('tmEditEmail').value;
      if (!nom || !email) { alert("Le nom et l'adresse e-mail sont obligatoires."); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { alert("Adresse e-mail invalide."); return; }
      const renamed = !!editEmail && email !== editEmail;
      if ((!editEmail || renamed) && teachersList.some(t => t.email === email)) { alert("Cette adresse existe déjà dans la liste."); return; }
      if (renamed && (editEmail === SUPER_ADMIN_EMAIL || editEmail === sessionUser.email)) { alert("L'adresse de l'administrateur principal ou du compte connecté ne peut pas être changée ici."); return; }
      if (renamed && !confirm(`Changer l'adresse de ${editEmail} en ${email} ?\n\n• Le planning et l'horaire seront reportés sur la nouvelle adresse.\n• Un mail pour choisir son mot de passe sera envoyé à ${email}.\n• L'ancienne adresse ne pourra plus se connecter.`)) return;
      if ((!editEmail || renamed) && !email.endsWith('@cesna.be') && !confirm(`L'adresse ${email} n'est pas en @cesna.be. Continuer quand même ?`)) return;

      let role = document.getElementById('tmRole').value;
      let actif = document.getElementById('tmActif').checked;
      if (editEmail && (editEmail === sessionUser.email || editEmail === SUPER_ADMIN_EMAIL)) { role = 'admin'; actif = true; }
      const courseIds = [...tmSelected].filter(id => courses.some(c => c.id === id));
      const isNew = !editEmail;
      const oldT = renamed ? teachersList.find(x => x.email === editEmail) : (editEmail ? teachersList.find(x => x.email === editEmail) : null);
      const aliases = ((oldT && Array.isArray(oldT.aliases)) ? oldT.aliases : []).concat(renamed ? [editEmail] : []);

      const btn = document.getElementById('teacherSaveBtn');
      btn.disabled = true;
      try {
        await saveTeacherDocs({nom, prenom, email, role, actif, courseIds, aliases});
        let renameNote = '';
        if (renamed) renameNote = await migrateTeacherEmail(editEmail, email);
        if (editEmail === sessionUser.email) {
          sessionUser.nom = nom; sessionUser.prenom = prenom;
          document.getElementById('userChipLabel').textContent = `${teacherLabel(sessionUser)} (admin)`;
        }
        let msg = isNew ? "Enseignant créé." : (renamed ? `Adresse changée : ${editEmail} → ${email}. ${renameNote}` : "Modifications enregistrées.");
        if (renamed && actif && LOGIN_MODE !== 'name') {
          try { await sendPasswordMail(email); msg += ` Un mail d'invitation (choix du mot de passe) a été envoyé à ${email}.`; }
          catch (e) { msg += ` Le mail n'a pas pu partir (${authErrorText(e)}) : utilisez le bouton ✉.`; }
        }
        if (isNew && actif && LOGIN_MODE === 'name') {
          msg = "Enseignant créé. (Mode sans mot de passe : aucun mail envoyé, il choisit simplement son nom à la connexion.)";
        } else if (isNew && actif) {
          try {
            await sendPasswordMail(email);
            msg = `Enseignant créé. Un mail d'invitation (choix du mot de passe) a été envoyé à ${email}.`;
          } catch (e) {
            msg = `Enseignant créé, mais le mail n'a pas pu partir (${authErrorText(e)}). Utilisez le bouton ✉ pour réessayer.`;
          }
        }
        await loadTeachers();
        resetTeacherForm();
        setTeachersMsg(msg, true);
      } catch (e) {
        setTeachersMsg("Enregistrement impossible : " + authErrorText(e), false);
      } finally {
        btn.disabled = false;
      }
    }

    // Reporte une adresse corrigée : supprime l'ancien profil, déplace l'horaire publié, remplace l'adresse dans le planning de l'année en cours
    async function migrateTeacherEmail(oldE, newE) {
      const notes = [];
      try {
        const b = db.batch();
        b.delete(db.collection(TEACHERS_COLLECTION).doc(oldE));
        b.delete(db.collection(DIRECTORY_COLLECTION).doc(oldE));
        await b.commit();
      } catch (e) { notes.push("Ancien profil non supprimé (" + authErrorText(e) + ")."); }
      try {
        const sn = await yc('horaires').doc(oldE).get();
        if (sn.exists) { await yc('horaires').doc(newE).set(sn.data()); await yc('horaires').doc(oldE).delete(); notes.push("Horaire publié déplacé."); }
      } catch (e) { notes.push("Horaire publié à republier."); }
      try {
        if (typeof plLoad === 'function') await plLoad();
        const eq = x => plEm(x) === plEm(oldE);
        let n = 0;
        (plan.slots || []).forEach(sl => { if ((sl.teachers || []).some(eq)) { sl.teachers = sl.teachers.map(x => eq(x) ? plEm(newE) : x).filter((x, i, a) => a.indexOf(x) === i); n++; } });
        ['dispos', 'avail'].forEach(k => { const o = plan[k] || {}; Object.keys(o).forEach(key => { if (plEm(key) === plEm(oldE)) { o[plEm(newE)] = o[key]; delete o[key]; n++; } }); });
        if (n && !YEAR_RO) { plPersist(); notes.push(`Planning mis à jour (${n} élément(s)).`); }
        else if (n) notes.push("Année archivée : planning non modifié.");
      } catch (e) { notes.push("Planning non mis à jour : " + ((e && e.message) || e)); }
      return notes.join(' ');
    }

    async function resendTeacherInvite(email) {
      if (!confirm(`Envoyer à ${email} un mail pour (re)choisir son mot de passe ?`)) return;
      try {
        await sendPasswordMail(email);
        setTeachersMsg(`Mail envoyé à ${email}.`, true);
      } catch (e) {
        setTeachersMsg("Envoi impossible : " + authErrorText(e), false);
      }
    }

    async function deleteTeacher(email) {
      if (email === sessionUser.email) { alert("Vous ne pouvez pas supprimer votre propre compte."); return; }
      if (email === SUPER_ADMIN_EMAIL) { alert("L'administrateur principal ne peut pas être supprimé."); return; }
      const t = teachersList.find(x => x.email === email);
      if (!t) return;
      if (!confirm(`Supprimer « ${teacherLabel(t)} » (${email}) ?\n\nIl disparaît de la liste de connexion et n'a plus accès à aucun cours. Les registres de présences ne sont pas effacés.`)) return;
      try {
        const batch = db.batch();
        batch.delete(db.collection(TEACHERS_COLLECTION).doc(email));
        batch.delete(db.collection(DIRECTORY_COLLECTION).doc(email));
        await batch.commit();
        const wasEditing = document.getElementById('tmEditEmail').value === email;
        await loadTeachers();
        if (wasEditing) resetTeacherForm();
        setTeachersMsg(`« ${teacherLabel(t)} » a été supprimé.`, true);
      } catch (e) {
        setTeachersMsg("Suppression impossible : " + authErrorText(e), false);
      }
    }

