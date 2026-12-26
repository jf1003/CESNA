    // -------------------------------------------------------------
    // CONNEXION (Firebase Authentication) : enseignants et administrateurs
    // - "enseignants/{email}" : profil complet (rôle, cours, accès), lisible par l'admin et par l'intéressé
    // - "annuaire/{email}"    : nom + prénom seulement, lisible avant connexion (liste déroulante de l'écran de login)
    // -------------------------------------------------------------
    // ================================================================
    //  MODE DE CONNEXION  (interrupteur)
    //   "name"     : PAUSE du mot de passe -> l'enseignant choisit seulement son nom (connexion anonyme Firebase).
    //                Les comptes administrateurs gardent leur mot de passe.
    //   "password" : connexion normale par mot de passe (e-mail @cesna.be).
    //  Pour revenir au mot de passe pour tout le monde : remplacer "name" par "password" ci-dessous.
    //  Dépannage : ajouter ?login=password à l'adresse de la page force le mode mot de passe (utile à l'administrateur).
    // ================================================================
    const LOGIN_MODE_DEFAULT = "password";
    const LOGIN_MODE = (new URLSearchParams(location.search).get('login') === 'password') ? 'password' : LOGIN_MODE_DEFAULT;
    const NAME_LOGIN_KEY = "CESNA_NAME_LOGIN";   // e-mail choisi (connexion par le nom)
    let adminNeedsPassword = false;               // un compte admin a été choisi : le mot de passe devient obligatoire

    const SUPER_ADMIN_EMAIL = "smeers.jeanfrancois@cesna.be";   // administrateur principal : toujours admin, non supprimable
    const TEACHERS_COLLECTION = "enseignants";
    const DIRECTORY_COLLECTION = "annuaire";
    let sessionUser = null;     // { email, nom, prenom, role, actif, courseIds }
    let loginMessage = null;    // message à montrer sur l'écran de connexion après un refus
    let appStarted = false;
    let secondaryApp = null;

    function normEmail(e) {
      return String(e || '').trim().toLowerCase();
    }

    function teacherLabel(t) {
      return `${String(t.nom || '').toUpperCase()} ${t.prenom || ''}`.trim() || t.email || '';
    }

    // ----- « Voir en tant que » (administrateurs) : l'application s'affiche comme chez l'enseignant choisi, en LECTURE SEULE -----
    //  Rien n'est écrit pendant ce mode (même verrou que les années archivées) ; « Reprendre mon identité » rétablit tout.
    let viewAs = null;   // { real: profil admin réel, prevRO: état de YEAR_RO avant, email }
    function applyIdentityUI() {
      const u = sessionUser;
      document.getElementById('userChipLabel').textContent = viewAs ? `👁 ${teacherLabel(u)}` : `${teacherLabel(u)}${u.role === 'admin' ? ' (admin)' : ''}`;
      document.querySelectorAll('.admin-only').forEach(el => el.classList.toggle('hidden', u.role !== 'admin'));
      if (u.role !== 'admin') { const dp = document.getElementById('courseDataPanel'); if (dp) dp.classList.add('hidden'); }   // « Infos & données » : réservé aux admins
      const anon = !!(fbAuth && fbAuth.currentUser && fbAuth.currentUser.isAnonymous);
      const pwdBtn = document.getElementById('changePwdBtn');
      if (pwdBtn) pwdBtn.classList.toggle('hidden', anon || !!viewAs);
      const ban = document.getElementById('viewAsBanner');
      if (ban) {
        ban.classList.toggle('hidden', !viewAs);
        ban.innerHTML = viewAs ? `<span>👁 Vue en tant que <strong>${escapeHtml(teacherLabel(u))}</strong> — lecture seule : rien ne peut être modifié.</span>
          <button onclick="stopViewAs()" class="px-2 py-0.5 rounded bg-white text-fuchsia-800 font-bold hover:bg-fuchsia-50">↩ Reprendre mon identité</button>` : '';
      }
      buildCourseSelector();
      if (currentCourseId && !canAccessCourse(currentCourseId)) onSelectOfficialCourse('');
      else if (currentCourseId) { try { renderTable(); } catch (e) { /* ignoré */ } }
      try { buildYearUI(); } catch (e) { /* ignoré */ }
      try { renderCoursesList(); } catch (e) { /* ignoré */ }
      try { refreshMyTasks(false); } catch (e) { /* ignoré */ }
    }
    async function startViewAs(email) {
      if (viewAs || !isLoggedAdmin()) return;
      const t = teachersList.find(x => x.email === email);
      if (!t || t.role === 'admin') return;
      try { flushGradeSave(); } catch (e) { /* ignoré */ }
      if (remoteSaveTimer && currentCourseId) {   // ce qui est en attente est envoyé AVANT de passer en lecture seule
        clearTimeout(remoteSaveTimer); remoteSaveTimer = null;
        try { await withTimeout(syncUnsent(), 6000); } catch (e) { /* ignoré */ }
      }
      viewAs = {real: sessionUser, prevRO: YEAR_RO, email};
      sessionUser = {email: t.email, nom: t.nom || '', prenom: t.prenom || '', role: 'teacher', actif: t.actif !== false,
        courseIds: Array.isArray(t.courseIds) ? t.courseIds.slice() : []};
      YEAR_RO = true;
      try { closeTeachersModal(); } catch (e) { /* ignoré */ }
      applyIdentityUI();
    }
    function stopViewAs() {
      if (!viewAs) return;
      sessionUser = viewAs.real;
      YEAR_RO = viewAs.prevRO;
      viewAs = null;
      applyIdentityUI();
    }

    function isLoggedAdmin() {
      return !!sessionUser && sessionUser.role === 'admin';
    }

    function canAccessCourse(courseId) {
      if (!sessionUser) return false;
      if (sessionUser.role === 'admin') return true;
      return Array.isArray(sessionUser.courseIds) && sessionUser.courseIds.includes(courseId);
    }

    function setLoginMsg(text, ok) {
      const el = document.getElementById('loginMsg');
      if (!el) return;
      el.textContent = text || '';
      el.classList.toggle('hidden', !text);
      el.classList.toggle('text-rose-700', !ok);
      el.classList.toggle('text-emerald-700', !!ok);
    }

    // Affiche / masque les éléments du mot de passe selon le mode
    function applyLoginUI() {
      const usePwd = LOGIN_MODE === 'password' || adminNeedsPassword;
      document.querySelectorAll('.login-pwd').forEach(el => el.classList.toggle('hidden', !usePwd));
      document.querySelectorAll('.login-name-only').forEach(el => el.classList.toggle('hidden', usePwd));
      document.getElementById('loginBtn').textContent = usePwd ? 'Se connecter' : 'Entrer';
    }

    function showLogin() {
      document.getElementById('loginOverlay').classList.remove('hidden');
      document.getElementById('loginPassword').value = '';
      applyLoginUI();
      if (loginMessage) {
        setLoginMsg(loginMessage.text, loginMessage.ok);
        loginMessage = null;
      }
    }

    function hideLogin() {
      document.getElementById('loginOverlay').classList.add('hidden');
    }

    function authErrorText(e) {
      const c = e && e.code;
      if (c === 'auth/invalid-credential' || c === 'auth/wrong-password' || c === 'auth/user-not-found' || c === 'auth/invalid-login-credentials') {
        return "Mot de passe incorrect. Si c'est votre première connexion (ou si vous l'avez oublié), cliquez sur « Mot de passe oublié / première connexion ».";
      }
      if (c === 'auth/too-many-requests') return "Trop d'essais. Patientez quelques minutes, ou utilisez « Mot de passe oublié ».";
      if (c === 'auth/network-request-failed') return "Pas de connexion internet.";
      if (c === 'auth/operation-not-allowed') return "La connexion par e-mail / mot de passe n'est pas activée dans Firebase (Authentication > Sign-in method).";
      if (c === 'auth/user-disabled') return "Ce compte est désactivé.";
      if (c === 'permission-denied') return "Accès refusé par Firestore (règles à mettre à jour ?).";
      return "Erreur : " + ((e && (e.code || e.message)) || e);
    }

    // Liste déroulante de l'écran de connexion
    async function loadLoginDirectory() {
      const sel = document.getElementById('loginTeacher');
      const list = [];
      try {
        const snap = await db.collection(DIRECTORY_COLLECTION).get();
        snap.forEach(d => {
          const x = d.data();
          if (x.actif !== false) list.push({email: d.id, nom: x.nom, prenom: x.prenom});
        });
      } catch (e) {
        console.warn("Annuaire illisible :", e);
        setLoginMsg("Impossible de charger la liste des enseignants (connexion internet ou règles Firestore).", false);
      }
      if (!list.some(t => t.email === SUPER_ADMIN_EMAIL)) {
        list.push({email: SUPER_ADMIN_EMAIL, nom: 'SMEERS', prenom: 'Jean-François'});
      }
      list.sort((a, b) => teacherLabel(a).localeCompare(teacherLabel(b), 'fr'));
      const keep = sel.value;
      sel.innerHTML = '<option value="">-- Choisissez votre nom --</option>';
      list.forEach(t => {
        const opt = document.createElement('option');
        opt.value = t.email;
        opt.textContent = teacherLabel(t);
        sel.appendChild(opt);
      });
      sel.value = keep;
    }

    function initLogin() {
      applyLoginUI();
      if (!fbAuth || !db) {
        setLoginMsg("Firebase est indisponible : impossible de se connecter. Vérifiez votre connexion internet puis rechargez la page.", false);
        return;
      }
      loadLoginDirectory();
      fbAuth.onAuthStateChanged(handleAuthChange);
    }

    async function handleAuthChange(user) {
      if (!user) {
        if (viewAs) { YEAR_RO = viewAs.prevRO; viewAs = null; const vb = document.getElementById('viewAsBanner'); if (vb) vb.classList.add('hidden'); }
        sessionUser = null;
        purgeSyncedLocalCopies();   // personne n'est connecté : les copies déjà en ligne ne restent pas sur l'ordinateur
        showLogin();
        return;
      }
      // Session anonyme (connexion par le nom) : valable seulement en mode « name »
      if (user.isAnonymous) {
        if (LOGIN_MODE !== 'name') { try { await fbAuth.signOut(); } catch (e) { /* ignoré */ } return; }
        await handleNameSession();
        return;
      }
      const email = normEmail(user.email);

      // Compte créé mais mot de passe jamais choisi via le mail : adresse non confirmée
      if (!user.emailVerified && email !== SUPER_ADMIN_EMAIL) {
        try { await user.sendEmailVerification(); } catch (e) { /* ignoré */ }
        loginMessage = {ok: false, text: "Votre adresse n'est pas encore confirmée. Utilisez « Mot de passe oublié / première connexion » pour choisir votre mot de passe (un mail de confirmation vient aussi de vous être envoyé)."};
        await fbAuth.signOut();
        return;
      }

      try {
        let profile = null;
        const snap = await db.collection(TEACHERS_COLLECTION).doc(email).get();
        if (snap.exists) profile = snap.data();

        if (email === SUPER_ADMIN_EMAIL) {
          profile = Object.assign({nom: 'SMEERS', prenom: 'Jean-François', courseIds: []}, profile || {}, {email: email, role: 'admin', actif: true});
          if (!snap.exists) await saveTeacherDocs(profile);   // crée son profil au premier passage
        }

        if (!profile || profile.actif === false) {
          loginMessage = {ok: false, text: "Votre accès n'est pas (ou plus) autorisé. Contactez l'administrateur."};
          await fbAuth.signOut();
          return;
        }
        profile.email = email;
        profile.courseIds = Array.isArray(profile.courseIds) ? profile.courseIds : [];
        enterApp(profile);
      } catch (e) {
        console.warn("Profil illisible :", e);
        loginMessage = {ok: false, text: authErrorText(e)};
        await fbAuth.signOut();
      }
    }

    function enterApp(profile) {
      sessionUser = profile;
      hideLogin();
      setLoginMsg('');
      document.getElementById('userChipLabel').textContent = `${teacherLabel(profile)}${profile.role === 'admin' ? ' (admin)' : ''}`;
      document.querySelectorAll('.admin-only').forEach(el => el.classList.toggle('hidden', profile.role !== 'admin'));
      if (profile.role !== 'admin') { const dp = document.getElementById('courseDataPanel'); if (dp) dp.classList.add('hidden'); }
      const anon = !!(fbAuth && fbAuth.currentUser && fbAuth.currentUser.isAnonymous);
      const pwdBtn = document.getElementById('changePwdBtn');
      if (pwdBtn) pwdBtn.classList.toggle('hidden', anon);   // pas de mot de passe en connexion par le nom
      if (!appStarted) {
        appStarted = true;
        yearGate(profile).then(ok => { if (ok) startCoursesSync(); });
      }
      buildCourseSelector();
      renderTable();
      setTimeout(() => refreshMyTasks(true), 2500);   // après le chargement du catalogue
    }

    // --- Connexion par le nom (mode pause du mot de passe) ---
    async function submitNameLogin() {
      const email = normEmail(document.getElementById('loginTeacher').value);
      if (!fbAuth) { setLoginMsg("Firebase est indisponible : impossible de se connecter.", false); return; }
      if (!email) { setLoginMsg("Choisissez votre nom dans la liste.", false); return; }
      if (email === SUPER_ADMIN_EMAIL) { adminNeedsPassword = true; applyLoginUI(); setLoginMsg("Compte administrateur : entrez votre mot de passe.", false); return; }
      const btn = document.getElementById('loginBtn');
      btn.disabled = true;
      setLoginMsg('Connexion…', true);
      try {
        const remember = document.getElementById('loginRemember').checked;
        const store = remember ? localStorage : sessionStorage;
        try { localStorage.removeItem(NAME_LOGIN_KEY); sessionStorage.removeItem(NAME_LOGIN_KEY); store.setItem(NAME_LOGIN_KEY, email); } catch (e) { /* ignoré */ }
        await fbAuth.setPersistence(remember ? firebase.auth.Auth.Persistence.LOCAL : firebase.auth.Auth.Persistence.SESSION);
        await fbAuth.signInAnonymously();
        // la suite (profil, droits) est gérée par handleAuthChange -> handleNameSession
      } catch (e) {
        setLoginMsg(e && e.code === 'auth/operation-not-allowed'
          ? "La connexion anonyme n'est pas activée dans Firebase (Authentication > Sign-in method > Anonyme)."
          : authErrorText(e), false);
      } finally {
        btn.disabled = false;
      }
    }

    function storedNameEmail() {
      try { return normEmail(sessionStorage.getItem(NAME_LOGIN_KEY) || localStorage.getItem(NAME_LOGIN_KEY)); } catch (e) { return ''; }
    }

    function clearStoredNameEmail() {
      try { localStorage.removeItem(NAME_LOGIN_KEY); sessionStorage.removeItem(NAME_LOGIN_KEY); } catch (e) { /* ignoré */ }
    }

    // Session anonyme ouverte : on retrouve le profil du nom choisi (les administrateurs sont renvoyés vers le mot de passe)
    async function handleNameSession() {
      const email = storedNameEmail();
      if (!email) { try { await fbAuth.signOut(); } catch (e) { /* ignoré */ } return; }
      try {
        const snap = await db.collection(TEACHERS_COLLECTION).doc(email).get();
        const profile = snap.exists ? snap.data() : null;
        if (email === SUPER_ADMIN_EMAIL || (profile && profile.role === 'admin')) {
          adminNeedsPassword = true;
          loginMessage = {ok: false, text: "Ce compte est administrateur : le mot de passe reste obligatoire. Entrez-le ci-dessous."};
          clearStoredNameEmail();
          await fbAuth.signOut();
          return;
        }
        if (!profile || profile.actif === false) {
          loginMessage = {ok: false, text: "Votre accès n'est pas (ou plus) autorisé. Contactez l'administrateur."};
          clearStoredNameEmail();
          await fbAuth.signOut();
          return;
        }
        profile.email = email;
        profile.courseIds = Array.isArray(profile.courseIds) ? profile.courseIds : [];
        enterApp(profile);
      } catch (e) {
        console.warn("Profil illisible :", e);
        loginMessage = {ok: false, text: e && e.code === 'permission-denied'
          ? "Accès refusé par Firestore : les règles doivent autoriser la connexion anonyme (voir la procédure fournie)."
          : authErrorText(e)};
        clearStoredNameEmail();
        await fbAuth.signOut();
      }
    }

    async function submitLogin() {
      if (LOGIN_MODE === 'name' && !adminNeedsPassword) { return submitNameLogin(); }
      // un administrateur choisi en mode « nom » : on s'assure qu'aucune session anonyme ne traîne
      const email = normEmail(document.getElementById('loginTeacher').value);
      const pwd = document.getElementById('loginPassword').value;
      if (!fbAuth) { setLoginMsg("Firebase est indisponible : impossible de se connecter.", false); return; }
      if (!email) { setLoginMsg("Choisissez votre nom dans la liste.", false); return; }
      if (!pwd) { setLoginMsg("Entrez votre mot de passe.", false); return; }
      const btn = document.getElementById('loginBtn');
      btn.disabled = true;
      setLoginMsg('Connexion…', true);
      try {
        const remember = document.getElementById('loginRemember').checked;
        await fbAuth.setPersistence(remember ? firebase.auth.Auth.Persistence.LOCAL : firebase.auth.Auth.Persistence.SESSION);
        await fbAuth.signInWithEmailAndPassword(email, pwd);
        // la suite (profil, droits) est gérée par handleAuthChange
      } catch (e) {
        setLoginMsg(authErrorText(e), false);
      } finally {
        btn.disabled = false;
      }
    }

    // Crée le compte (mot de passe aléatoire inconnu) s'il n'existe pas encore, sans toucher à la session en cours
    function randomPassword() {
      const a = new Uint32Array(6);
      crypto.getRandomValues(a);
      return Array.from(a, n => n.toString(36)).join('') + 'Aa1!';
    }

    async function ensureAuthAccount(email) {
      if (!secondaryApp) secondaryApp = firebase.initializeApp(firebaseConfig, 'compte-secondaire');
      const a2 = secondaryApp.auth();
      try {
        await a2.createUserWithEmailAndPassword(email, randomPassword());
      } catch (e) {
        if (!e || e.code !== 'auth/email-already-in-use') throw e;
      } finally {
        try { await a2.signOut(); } catch (e) { /* ignoré */ }
      }
    }

    // Mail « choisissez votre mot de passe » (première connexion ou mot de passe oublié)
    async function sendPasswordMail(email) {
      await ensureAuthAccount(email);
      await fbAuth.sendPasswordResetEmail(email);
    }

    async function forgotPassword() {
      const email = normEmail(document.getElementById('loginTeacher').value);
      if (!fbAuth) { setLoginMsg("Firebase est indisponible.", false); return; }
      if (!email) { setLoginMsg("Choisissez d'abord votre nom dans la liste.", false); return; }
      setLoginMsg('Envoi du mail…', true);
      try {
        await sendPasswordMail(email);
        setLoginMsg(`Un mail vient d'être envoyé à ${email}. Ouvrez-le, cliquez sur le lien et choisissez votre mot de passe, puis revenez ici pour vous connecter. (Pensez à regarder les courriers indésirables.)`, true);
      } catch (e) {
        setLoginMsg(authErrorText(e), false);
      }
    }

    // Envoie à l'utilisateur connecté un mail pour choisir un nouveau mot de passe
    async function changeMyPassword() {
      if (!sessionUser) return;
      if (!confirm(`Envoyer un mail à ${sessionUser.email} pour choisir un nouveau mot de passe ?`)) return;
      try {
        await fbAuth.sendPasswordResetEmail(sessionUser.email);
        alert(`Mail envoyé à ${sessionUser.email}. Cliquez sur le lien qu'il contient pour choisir votre nouveau mot de passe.`);
      } catch (e) {
        alert(authErrorText(e));
      }
    }

    async function logout() {
      try { flushGradeSave(); } catch (e) { /* ignoré */ }
      // une sauvegarde en ligne en attente est envoyée avant de couper la session
      if (Object.keys(unsent).length) {
        clearTimeout(remoteSaveTimer);
        remoteSaveTimer = null;
        try { await withTimeout(syncUnsent(), 6000); } catch (e) { /* ignoré */ }
      }
      stopRemoteSync();
      try { await purgeLocalCopiesOnLogout(); } catch (e) { /* ignoré : les copies sont conservées */ }
      clearStoredNameEmail();
      try { await fbAuth.signOut(); } catch (e) { /* ignoré */ }
      location.reload();   // repart d'une page vide : rien de l'utilisateur précédent ne reste en mémoire
    }

