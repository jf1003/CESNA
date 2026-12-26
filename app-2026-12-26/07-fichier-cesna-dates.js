    // -------------------------------------------------------------
    // GESTION DU FICHIER .cesna (ONEDRIVE / TEAMS)
    // -------------------------------------------------------------
    function saveToFileCESNa() {
      if (!ensureCourseSelected()) return;
      const payload = {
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
        exportedAt: new Date().toISOString()
      };

      const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(payload, null, 2));
      const downloadAnchor = document.createElement('a');
      const filename = (courseTitle ? courseTitle.replace(/[^a-z0-9_-]/gi, '_') : 'Registre_CESNa') + '.cesna';
      downloadAnchor.setAttribute("href", dataStr);
      downloadAnchor.setAttribute("download", filename);
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
    }

    function openFileCESNa() {
      document.getElementById('cesnaFileHiddenInput').click();
    }

    function handleFileCESNaSelected(event) {
      const file = event.target.files[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const parsed = JSON.parse(e.target.result);
          const fileCode = parsed.adminMetadata && parsed.adminMetadata.codeUE;
          const matchCourse = courses.find(c => c.codeUE === fileCode);
          if (matchCourse) {
            if (!canAccessCourse(matchCourse.id)) {
              alert("Vous n'avez pas accès à ce cours.");
              return;
            }
            currentCourseId = matchCourse.id;
          } else if (!currentCourseId) {
            alert("Ce fichier ne correspond à aucune UE de la liste. Choisissez d'abord une UE dans le menu déroulant, puis rouvrez le fichier.");
            return;
          }
          updateCourseUI();
          startRemoteSync(currentCourseId);
          courseTitle = parsed.courseTitle || "";
          adminMetadata = Object.assign(blankAdminMetadata(), parsed.adminMetadata || {});
          applyCurrentCourseToMetadata();
          students = parsed.students || [];
          sessions = parsed.sessions || [];
          attendanceData = parsed.attendanceData || {};
          abandonedStudents = parsed.abandonedStudents || {};
          grades = parsed.grades || {};
          aaGrades = parsed.aaGrades || {};
          cdeValidation = parsed.cdeValidation || null;
          studentNotes = parsed.studentNotes || {};
          session2Date = parsed.session2Date || '';
          replaceOnline(currentCourseId);   // ouverture d'un fichier : son contenu remplace le registre en ligne

          document.getElementById('courseTitleInput').value = courseTitle;
          syncMetadataInputs();
          saveToStorage();
          renderTable();
          alert("Fichier de cours CESNa chargé avec succès !");
        } catch (err) {
          alert("Format de fichier invalide.");
        }
      };
      reader.readAsText(file);
      event.target.value = "";
    }

    // -------------------------------------------------------------
    // DÉCOUPAGE CONTINU DE DATES (8/09/269/09/26...)
    // -------------------------------------------------------------
    function parseContinuousDates(raw) {
      if (!raw) return [];
      const clean = raw.trim();
      const regex = /(\d{1,2}\/\d{1,2}\/\d{2,4}|\d{1,2}\/\d{1,2})/g;
      const matches = clean.match(regex);
      if (matches && matches.length > 0) {
        return matches.map(m => m.trim());
      }
      return clean.split(/[,;\n\s]+/).filter(Boolean);
    }

    function previewParsedDates(val) {
      const box = document.getElementById('datesPreviewTagBox');
      const parsed = parseContinuousDates(val);
      box.innerHTML = '';
      parsed.forEach(d => {
        const tag = document.createElement('span');
        tag.className = "bg-blue-100 text-blue-900 border border-blue-300 font-bold px-1.5 py-0.5 rounded text-[10px]";
        tag.innerText = d;
        box.appendChild(tag);
      });
    }

    // -------------------------------------------------------------
    // DATES DE SÉANCES : lecture, normalisation, tri chronologique
    // -------------------------------------------------------------
    function parseSessionDate(str) {
      const m = String(str || '').match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
      if (!m) return null;
      const day = parseInt(m[1], 10);
      const month = parseInt(m[2], 10);
      let year;
      if (m[3]) {
        year = parseInt(m[3], 10);
        if (m[3].length === 2) year += 2000;
      } else {
        const ay = String((adminMetadata && adminMetadata.academicYear) || '').match(/(20\d{2})/);
        const startYear = ay ? parseInt(ay[1], 10) : new Date().getFullYear();
        year = month >= 9 ? startYear : startYear + 1;
      }
      if (month < 1 || month > 12 || day < 1 || day > 31) return null;
      return {day, month, year};
    }

    function normalizeSessionDate(raw) {
      const d = parseSessionDate(raw);
      if (!d) return raw;
      return `${d.day}/${String(d.month).padStart(2, '0')}/${String(d.year % 100).padStart(2, '0')}`;
    }

    function sessionSortKey(sess) {
      const d = parseSessionDate(sess.date);
      if (!d) return Number.MAX_SAFE_INTEGER;
      const t = String(sess.start || '').match(/(\d{1,2}):(\d{2})/);
      const minutes = t ? parseInt(t[1], 10) * 60 + parseInt(t[2], 10) : 0;
      return new Date(d.year, d.month - 1, d.day).getTime() + minutes * 60000;
    }

    function sortSessions() {
      sessions.sort((a, b) => sessionSortKey(a) - sessionSortKey(b));
    }

    function deleteSession(sessionId) {
      if (!isLoggedAdmin()) return;   // réservé aux admins
      if (roBlock()) return;
      const sess = sessions.find(x => x.id === sessionId);
      if (!sess) return;
      const suffix = `_${sessionId}`;
      const keys = Object.keys(attendanceData).filter(k => k.endsWith(suffix));
      const encoded = keys.filter(k => attendanceData[k] && attendanceData[k].status && attendanceData[k].status !== '?').length;
      const msg = encoded > 0
        ? `Supprimer la séance du ${sess.date} ?\n\n${encoded} pointage(s) déjà encodé(s) pour cette séance seront définitivement effacés.`
        : `Supprimer la séance du ${sess.date} ?`;
      if (!confirm(msg)) return;
      indicateSaving();
      sessions = sessions.filter(x => x.id !== sessionId);
      keys.forEach(k => delete attendanceData[k]);
      saveToStorage();
      renderTable();
    }

    // -------------------------------------------------------------
    // CALCUL DU TAUX DE PRÉSENCE
    // -------------------------------------------------------------
    function isSessionRealised(sess, encoded) {
      const d = parseSessionDate(sess.date);
      if (!d) return true;
      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const day = new Date(d.year, d.month - 1, d.day).getTime();
      if (day < today) return true;
      if (day === today) return encoded;
      return false;
    }

    function calculateStudentRate(studentId) {
      let eligibleSessions = 0;
      let presencePoints = 0;

      sessions.forEach(sess => {
        const record = attendanceData[`${studentId}_${sess.id}`];
        const status = record ? record.status : '?';

        if (!isSessionRealised(sess, status !== '?')) return;
        // T (inscription tardive), D (dispensé) et CM (certificat médical) : non pénalisants
        if (status === 'T' || status === 'D' || status === 'CM' || status === 'E' || status === 'J') return;

        eligibleSessions++;

        if (status === 'P' || status === 'M') {
          presencePoints += 1.0;
        } else if (status === 'R') {
          presencePoints += (record.quotite !== undefined ? record.quotite : 1.0);
        }
      });

      if (eligibleSessions === 0) return null;
      return Math.round((presencePoints / eligibleSessions) * 100);
    }

    function fmtRate(r) {
      return r === null ? '–' : `${r} %`;
    }

